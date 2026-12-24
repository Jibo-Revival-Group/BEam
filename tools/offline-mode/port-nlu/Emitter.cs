using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

namespace PortNlu;

/// <summary>
/// Writes the C# members reachable from the roots as JavaScript for Jibo's Node 6. It works on Roslyn's operation tree, where
/// overloads, default arguments, implicit conversions and constants are already resolved. Tasks run synchronously. What .NET
/// itself supplies (string, Regex, LINQ, dates...) is called as $B.Type_Member and lives in runtime.js.
/// </summary>
internal sealed class Emitter(CSharpCompilation compilation, HashSet<string> skippedTypes, Dictionary<string, string> replaced)
{
    private readonly HashSet<ISymbol> _seen = new(SymbolEqualityComparer.Default);
    private readonly Queue<ISymbol> _queue = new();
    private readonly SortedDictionary<string, (INamedTypeSymbol Type, SortedDictionary<string, string> Members)> _types = new(StringComparer.Ordinal);
    public readonly SortedDictionary<string, string> External = new(StringComparer.Ordinal);
    public readonly SortedSet<string> Problems = new(StringComparer.Ordinal);

    private Stack<List<string>> _hoist = new();
    private Stack<string> _conditional = new();
    private Stack<string> _patternInput = new();
    private Stack<string> _initTarget = new();
    private Stack<string> _switches = new();
    private int _temp;
    private IMethodSymbol? _method;

    // ---- which members ----
    public void Root(string name)
    {
        var dot = name.LastIndexOf('.', name.EndsWith("..ctor") ? name.Length - 6 : name.Length - 1);
        var type = compilation.GetTypeByMetadataName(name[..dot]) ?? throw new InvalidOperationException("No type " + name);
        var members = type.GetMembers(name[(dot + 1)..]);
        if (members.Length == 0) throw new InvalidOperationException("No member " + name);
        if (name.EndsWith("..ctor")) NeedType(type);
        foreach (var member in members)
            if (member is IMethodSymbol { IsImplicitlyDeclared: true } ctor) ImplicitConstructor(type, ctor); else Need(member);
    }

    public bool Uses(string type, string member) => _seen.Any(s => s.Name == member && s.ContainingType?.Name == type);

    private static bool InSource(ISymbol s) => s.OriginalDefinition.DeclaringSyntaxReferences.Length > 0;

    private void Need(ISymbol symbol)
    {
        symbol = symbol.OriginalDefinition;
        if (symbol is IMethodSymbol { ReducedFrom: { } reduced }) symbol = reduced;
        if (symbol is IMethodSymbol { AssociatedSymbol: { } owner }) symbol = owner;
        if (symbol is IMethodSymbol { PartialImplementationPart: { } part }) symbol = part;
        if (!InSource(symbol) || !_seen.Add(symbol)) return;
        _queue.Enqueue(symbol);
        if (symbol.ContainingType?.TypeKind != TypeKind.Interface) return;
        foreach (var type in compilation.GetSymbolsWithName(_ => true, SymbolFilter.Type).OfType<INamedTypeSymbol>())
            if (type.TypeKind != TypeKind.Interface && type.AllInterfaces.Contains(symbol.ContainingType, SymbolEqualityComparer.Default)
                && type.FindImplementationForInterfaceMember(symbol) is { } implementation && _seen.Contains(type)) Need(implementation);
    }

    private void NeedType(INamedTypeSymbol type)
    {
        type = type.OriginalDefinition;
        if (!InSource(type) || type.TypeKind is TypeKind.Interface or TypeKind.Enum || !_seen.Add(type)) return;
        Bucket(type);
        if (type.BaseType is { } b && InSource(b)) NeedType(b);
        foreach (var contract in type.AllInterfaces.Where(InSource))
            foreach (var member in contract.GetMembers().Where(m => _seen.Contains(m)))
                if (type.FindImplementationForInterfaceMember(member) is { } implementation) Need(implementation);
    }

    private SortedDictionary<string, string> Bucket(INamedTypeSymbol type)
    {
        var name = TypeName(type);
        if (!_types.TryGetValue(name, out var entry)) _types[name] = entry = (type.OriginalDefinition, new(StringComparer.Ordinal));
        return entry.Members;
    }

    // Two private types of different classes may share a name: nested ones carry their owner's.
    private static string TypeName(INamedTypeSymbol type) =>
        (type.ContainingType is { } outer ? TypeName(outer) : "$") + (type.ContainingType is null ? "" : "_") + type.Name;

    private static ISymbol Contract(ISymbol member)
    {
        while (true)
        {
            var overridden = member switch { IMethodSymbol m => (ISymbol?)m.OverriddenMethod, IPropertySymbol p => p.OverriddenProperty, _ => null };
            if (overridden is null || !InSource(overridden)) break;
            member = overridden;
        }
        return member.ContainingType.AllInterfaces.Where(InSource).SelectMany(i => i.GetMembers(member.Name))
            .FirstOrDefault(m => SymbolEqualityComparer.Default.Equals(member.ContainingType.FindImplementationForInterfaceMember(m), member)) ?? member;
    }

    private static string MemberName(ISymbol member)
    {
        member = member.OriginalDefinition;
        if (member is not IMethodSymbol method) return member.Name;
        if (method.ReducedFrom is { } reduced) method = reduced;
        if (method.PartialDefinitionPart is { } definition) method = definition;
        member = Contract(method);
        var same = member.ContainingType.GetMembers(member.Name).OfType<IMethodSymbol>().Where(m => m.PartialDefinitionPart is null).ToList();
        var index = same.FindIndex(m => SymbolEqualityComparer.Default.Equals(m, member));
        return member.Name + (index > 0 ? "_" + index : "");
    }

    private static string Constructor(IMethodSymbol ctor) =>
        "ctor" + ctor.ContainingType.OriginalDefinition.InstanceConstructors.ToList().FindIndex(c => SymbolEqualityComparer.Default.Equals(c, ctor.OriginalDefinition));

    // ---- output ----
    public string Run()
    {
        while (_queue.Count > 0)
        {
            var symbol = _queue.Dequeue();
            if (symbol is INamedTypeSymbol || symbol.ContainingType.TypeKind == TypeKind.Interface) continue;
            if (symbol.IsStatic || symbol is IFieldSymbol) Bucket(symbol.ContainingType);
            var key = symbol.ContainingType.Name + "." + symbol.Name;
            try
            {
                var code = replaced.TryGetValue(key, out var hand) ? Replacement(symbol, hand) : Member(symbol);
                if (code is not null) Bucket(symbol.ContainingType)[(symbol is IMethodSymbol m && m.MethodKind == MethodKind.Constructor ? Constructor(m) : MemberName(symbol))] = code;
            }
            catch (Exception error) when (error is not InvalidOperationException { Message: "stop" }) { Problems.Add($"{symbol.ToDisplayString()}: {error.Message} {error.StackTrace?.Split('\n')[0]}"); }
        }
        var text = new StringBuilder();
        var written = new HashSet<string>(StringComparer.Ordinal);
        void Write(string name)
        {
            if (!written.Add(name)) return;
            var (type, members) = _types[name];
            var parent = type.BaseType is { } b && InSource(b) ? TypeName(b) : null;
            if (parent is not null && _types.ContainsKey(parent)) Write(parent);
            text.Append($"class {name}{(parent is null ? "" : " extends " + parent)} {{}}\n");
            if (type.IsRecord || type.IsValueType) text.Append($"{name}.prototype.$record = true;\n");
            foreach (var code in members.Values) text.Append(code).Append('\n');
        }
        foreach (var name in _types.Keys) Write(name);
        return text.ToString();
    }

    private string Replacement(ISymbol symbol, string hand) => symbol is IMethodSymbol method
        ? $"{TypeName(symbol.ContainingType)}{(symbol.IsStatic ? "" : ".prototype")}.{(method.MethodKind == MethodKind.Constructor ? Constructor(method) : MemberName(symbol))} = function ({Parameters(method)}) {{ return {hand}; }};"
        : $"$lazy({TypeName(symbol.ContainingType)}, '{symbol.Name}', () => {hand});";

    private IOperation? Operation(SyntaxNode node) => compilation.GetSemanticModel(node.SyntaxTree).GetOperation(node);

    private void Begin(IMethodSymbol? method) { _hoist = new(); _conditional = new(); _patternInput = new(); _initTarget = new(); _switches = new(); _temp = 0; _method = method; }

    private string? Member(ISymbol symbol)
    {
        var type = TypeName(symbol.ContainingType);
        var target = type + (symbol.IsStatic ? "" : ".prototype");
        switch (symbol)
        {
            case IFieldSymbol field:
            {
                if (!field.IsStatic || field.IsConst) return null;
                var initializer = (field.DeclaringSyntaxReferences[0].GetSyntax() as VariableDeclaratorSyntax)?.Initializer;
                return StaticValue(type, field.Name, field.Type, initializer);
            }
            case IPropertySymbol property:
            {
                var syntax = property.DeclaringSyntaxReferences[0].GetSyntax();
                if (syntax is not BasePropertyDeclarationSyntax declaration) return null; // positional record property
                var arrow = declaration switch { PropertyDeclarationSyntax p => p.ExpressionBody, IndexerDeclarationSyntax i => i.ExpressionBody, _ => null };
                var get = declaration.AccessorList?.Accessors.FirstOrDefault(a => a.IsKind(SyntaxKind.GetAccessorDeclaration));
                if (arrow is null && get is { Body: null, ExpressionBody: null } or null)
                    return property.IsStatic ? StaticValue(type, property.Name, property.Type, (declaration as PropertyDeclarationSyntax)?.Initializer) : null;
                var set = declaration.AccessorList?.Accessors.FirstOrDefault(a => a.IsKind(SyntaxKind.SetAccessorDeclaration) || a.IsKind(SyntaxKind.InitAccessorDeclaration));
                if (property.IsIndexer) { Begin(property.GetMethod); return $"{target}.$item = function ({Parameters(property.GetMethod!)}) {Body((SyntaxNode?)arrow ?? get!)};"; }
                Begin(property.GetMethod);
                var getter = $"get() {Body((SyntaxNode?)arrow ?? get!)}";
                Begin(property.SetMethod);
                var setter = set is null ? "" : $", set(value) {Body(set)}";
                return $"Object.defineProperty({target}, '{property.Name}', {{ configurable: true, {getter}{setter} }});";
            }
            case IMethodSymbol { MethodKind: MethodKind.Constructor } ctor: return ConstructorCode(ctor, type);
            case IMethodSymbol method:
            {
                Begin(method);
                var generated = method.GetAttributes().FirstOrDefault(a => a.AttributeClass?.Name == "GeneratedRegexAttribute");
                if (generated is not null)
                    return $"{target}.{MemberName(method)} = $once(() => new $B.Regex({Literal(generated.ConstructorArguments[0].Value)}, {(generated.ConstructorArguments.Length > 1 ? generated.ConstructorArguments[1].Value : 0)}));";
                if (method.IsAbstract) return null;
                var syntax = method.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).OfType<BaseMethodDeclarationSyntax>().First(m => m.Body is not null || m.ExpressionBody is not null);
                return $"{target}.{MemberName(method)} = function ({Parameters(method)}) {Body((SyntaxNode?)syntax.Body ?? syntax.ExpressionBody!)};";
            }
        }
        throw new NotSupportedException(symbol.Kind.ToString());
    }

    private string StaticValue(string type, string name, ITypeSymbol valueType, EqualsValueClauseSyntax? initializer)
    {
        Begin(null);
        return $"$lazy({type}, '{name}', () => {Scoped(() => initializer is null ? Default(valueType) : Initializer(initializer))});";
    }

    private string Initializer(EqualsValueClauseSyntax clause) => Operation(clause) switch
    {
        ISymbolInitializerOperation symbol => Ex(symbol.Value),
        { } other => Ex(other),
        _ => throw new NotSupportedException("initializer")
    };

    /// <summary>An expression with its own temporaries, as an arrow function's body.</summary>
    private string Scoped(Func<string> expression)
    {
        _hoist.Push([]);
        var code = expression();
        var names = _hoist.Pop();
        return names.Count > 0 ? $"{{ let {string.Join(", ", names)}; return {code}; }}" : code.StartsWith('{') ? "(" + code + ")" : code;
    }

    private string Body(SyntaxNode syntax)
    {
        var iterator = _method is not null && syntax.DescendantNodes(n => n is not LocalFunctionStatementSyntax and not AnonymousFunctionExpressionSyntax).Any(n => n is YieldStatementSyntax);
        var operation = syntax is AccessorDeclarationSyntax accessor ? Operation((SyntaxNode?)accessor.Body ?? accessor.ExpressionBody!) : Operation(syntax);
        if (operation is null && syntax is ArrowExpressionClauseSyntax arrow) operation = Operation(arrow.Expression);
        return FunctionBody(operation switch { IMethodBodyOperation m => m.BlockBody ?? m.ExpressionBody!, null => throw new NotSupportedException("no body"), _ => operation }, iterator);
    }

    private string FunctionBody(IOperation operation, bool iterator)
    {
        string code;
        if (operation is IBlockOperation block) code = Block(block);
        else code = $"{{ return {Scoped2(() => Ex(operation))} }}";
        // Everything is eager here, so an iterator becomes the list of what it yields.
        return iterator ? $"{{ return Array.from((function* () {code}).call(this)); }}" : code;
    }

    private string Scoped2(Func<string> expression) { var code = Scoped(expression); return code.StartsWith("{ let ") ? $"(() => {code})();" : code + ";"; }

    private string ConstructorCode(IMethodSymbol ctor, string type)
    {
        Begin(ctor);
        _hoist.Push([]);
        var body = new StringBuilder();
        var syntax = ctor.DeclaringSyntaxReferences[0].GetSyntax();
        var declaration = syntax as ConstructorDeclarationSyntax;
        var operation = declaration is null ? null : Operation(declaration) as IConstructorBodyOperation;
        var chained = declaration?.Initializer?.IsKind(SyntaxKind.ThisConstructorInitializer) == true;
        if (syntax is TypeDeclarationSyntax { BaseList: { } bases } && bases.Types.OfType<PrimaryConstructorBaseTypeSyntax>().FirstOrDefault() is { } primary
            && Operation(primary) is IInvocationOperation baseCall) body.Append(Ex(baseCall)).Append(";\n");
        if (!chained)
        {
            foreach (var member in ctor.ContainingType.GetMembers().Where(m => !m.IsStatic && !m.IsImplicitlyDeclared || m is IPropertySymbol { IsStatic: false } && InSource(m)))
            {
                var node = member.DeclaringSyntaxReferences[0].GetSyntax();
                if (member is IFieldSymbol field) body.Append($"this.{field.Name} = {((node as VariableDeclaratorSyntax)?.Initializer is { } v ? Initializer(v) : Default(field.Type))};\n");
                else if (member is IPropertySymbol property)
                {
                    if (node is ParameterSyntax) { if (declaration is null) body.Append($"this.{property.Name} = {Local(property.Name)};\n"); else body.Append($"this.{property.Name} = {Default(property.Type)};\n"); }
                    else if (node is PropertyDeclarationSyntax { ExpressionBody: null } p && p.AccessorList!.Accessors.All(a => a.Body is null && a.ExpressionBody is null))
                        body.Append($"this.{property.Name} = {(p.Initializer is { } v ? Initializer(v) : Default(property.Type))};\n");
                }
            }
        }
        // A class's primary constructor parameters stay readable from every member.
        var captured = declaration is null && !ctor.ContainingType.IsRecord ? string.Concat(ctor.Parameters.Select(p => $"this.p_{p.Name} = {Local(p.Name)};\n")) : "";
        if (operation?.Initializer is { } initializer) body.Insert(0, Statement(initializer));
        if (operation?.BlockBody is { } block) body.Append(Statement(block));
        if (operation?.ExpressionBody is { } expression) body.Append(Statement(expression));
        var names = _hoist.Pop();
        return $"{type}.prototype.{Constructor(ctor)} = function ({Parameters(ctor)}) {{\n{(names.Count > 0 ? $"let {string.Join(", ", names)};\n" : "")}{captured}{body}return this;\n}};";
    }

    private static readonly HashSet<string> Reserved = new(StringComparer.Ordinal) { "arguments", "eval", "function", "var", "let", "with", "yield", "delete", "new", "default",
        "typeof", "export", "import", "extends", "super", "await", "debugger", "instanceof", "package", "static", "interface", "class", "enum", "this", "case", "const", "null", "in", "require", "module", "Array", "Object", "Math", "String", "Number" };
    private static string Local(string name) => Reserved.Contains(name) ? name + "$" : name;
    private static string Parameters(IMethodSymbol method) => string.Join(", ", method.Parameters.Select((p, i) => p.Name == "_" ? "_" + i : Local(p.Name)));
    private string Temp() { var name = "$" + ++_temp; _hoist.Peek().Add(name); return name; }

    private string Block(IBlockOperation block)
    {
        var code = new StringBuilder("{\n");
        // Local functions may be called above where they are written.
        foreach (var function in block.Operations.OfType<ILocalFunctionOperation>()) code.Append(Statement(function));
        foreach (var statement in block.Operations.Where(o => o is not ILocalFunctionOperation)) code.Append(Statement(statement));
        return code.Append('}').ToString();
    }

    private string Embedded(IOperation statement) => statement is IBlockOperation block ? Block(block) : "{ " + Statement(statement) + "}";

    private string Statement(IOperation op)
    {
        _hoist.Push([]);
        var code = StatementCore(op);
        var names = _hoist.Pop();
        if (names.Count == 0) return code;
        var declarations = $"let {string.Join(", ", names.Distinct())};\n";
        // Variables of an if or a plain statement live on after it; those of loops, switches and so on do not.
        return op is IConditionalOperation or IExpressionStatementOperation or IVariableDeclarationGroupOperation or IReturnOperation or IVariableInitializerOperation
            ? declarations + code : $"{{ {declarations}{code}}}\n";
    }

    private string StatementCore(IOperation op)
    {
        switch (op)
        {
            case IBlockOperation block: return Block(block) + "\n";
            case IEmptyOperation: return "";
            case ILocalFunctionOperation f:
            {
                var iterator = f.Syntax.DescendantNodes().Any(n => n is YieldStatementSyntax);
                return $"const {Local(f.Symbol.Name)} = ({Parameters(f.Symbol)}) => {FunctionBody(f.Body!, iterator)};\n";
            }
            case IVariableDeclarationGroupOperation group: return string.Concat(group.Declarations.Select(d => Declaration(d) + ";\n"));
            case IVariableDeclarationOperation d: return Declaration(d) + ";\n";
            case IExpressionStatementOperation { Operation: var inner }: { var code = Ex(inner); return code is "null" ? "" : code + ";\n"; }
            case IReturnOperation { Kind: OperationKind.YieldReturn } y: return $"yield {Ex(y.ReturnedValue!)};\n";
            case IReturnOperation { Kind: OperationKind.YieldBreak }: return "return;\n";
            case IReturnOperation r: return r.ReturnedValue is null ? "return;\n" : $"return {Ex(r.ReturnedValue)};\n";
            case IConditionalOperation c:
                return $"if ({Ex(c.Condition)}) {Embedded(c.WhenTrue)}{(c.WhenFalse is null ? "" : " else " + (c.WhenFalse is IConditionalOperation ? "{ " + Statement(c.WhenFalse) + "}" : Embedded(c.WhenFalse)))}\n";
            case IForEachLoopOperation loop:
            {
                var source = loop.Collection is IConversionOperation { IsImplicit: true } conversion ? conversion.Operand : loop.Collection;
                var items = $"$it({Ex(source)})";
                _switches.Push("");
                var code = loop.LoopControlVariable switch
                {
                    IVariableDeclaratorOperation v => $"for (const {Local(v.Symbol.Name)} of {items}) {Embedded(loop.Body)}\n",
                    IDeclarationExpressionOperation { Expression: ITupleOperation tuple } => ForEachTuple(tuple, items, loop),
                    ITupleOperation tuple => ForEachTuple(tuple, items, loop),
                    _ => throw new NotSupportedException("foreach variable")
                };
                _switches.Pop();
                return code;
            }
            case IForLoopOperation loop:
            {
                _switches.Push("");
                var before = string.Join(", ", loop.Before.Select(b => b switch
                {
                    IVariableDeclarationGroupOperation g => string.Join(", ", g.Declarations.Select(Declaration)),
                    IVariableDeclarationOperation d => Declaration(d),
                    IExpressionStatementOperation e => Ex(e.Operation), _ => throw new NotSupportedException("for")
                }));
                var code = $"for ({before}; {(loop.Condition is null ? "" : Ex(loop.Condition))}; {string.Join(", ", loop.AtLoopBottom.Select(b => Ex(((IExpressionStatementOperation)b).Operation)))}) {Embedded(loop.Body)}\n";
                _switches.Pop();
                return code;
            }
            case IWhileLoopOperation loop:
            {
                _switches.Push("");
                var condition = Ex(loop.Condition!); if (loop.ConditionIsUntil) condition = $"!({condition})";
                var code = loop.ConditionIsTop ? $"while ({condition}) {Embedded(loop.Body)}\n" : $"do {Embedded(loop.Body)} while ({condition});\n";
                _switches.Pop();
                return code;
            }
            case IBranchOperation { BranchKind: BranchKind.Continue }: return "continue;\n";
            case IBranchOperation { BranchKind: BranchKind.Break }: return _switches.Peek() is { Length: > 0 } outer ? $"break {outer};\n" : "break;\n";
            case ISwitchOperation s:
            {
                var value = Temp(); var label = "s" + value[1..];
                var code = new StringBuilder($"{label}: {{ {value} = {Ex(s.Value)};\n");
                _switches.Push(label);
                foreach (var section in s.Cases.OrderBy(c => c.Clauses.Any(k => k is IDefaultCaseClauseOperation)))
                {
                    var tests = section.Clauses.Select(clause => clause switch
                    {
                        IDefaultCaseClauseOperation => "true",
                        ISingleValueCaseClauseOperation single => $"{value} === {Ex(single.Value)}",
                        IPatternCaseClauseOperation p => $"({Pattern(p.Pattern, value)}{(p.Guard is null ? "" : " && " + Ex(p.Guard))})",
                        _ => throw new NotSupportedException("case")
                    });
                    code.Append($"if ({string.Join(" || ", tests)}) {{\n{string.Concat(section.Body.Select(Statement))}}}\n");
                }
                _switches.Pop();
                return code.Append("}\n").ToString();
            }
            case ITryOperation t:
            {
                var code = new StringBuilder("try " + Block(t.Body));
                if (t.Catches.Length > 0)
                {
                    code.Append(" catch ($e) {\n");
                    var open = false; var all = false;
                    foreach (var clause in t.Catches)
                    {
                        var test = clause.ExceptionType is null || clause.ExceptionType.Name is "Exception" or "Object" ? "true" : $"$isError($e, '{clause.ExceptionType.Name}')";
                        var name = clause.ExceptionDeclarationOrExpression is IVariableDeclaratorOperation v ? Local(v.Symbol.Name) : null;
                        if (name is not null) code.Insert(0, $"let {name};\n");
                        if (name is not null) test = $"({name} = $e, {test})";
                        if (clause.Filter is not null) test += $" && ({Ex(clause.Filter)})";
                        all |= test == "true";
                        code.Append(open ? " else " : "").Append($"if ({test}) {Block(clause.Handler)}"); open = true;
                    }
                    code.Append(all ? "\n}" : " else { throw $e; }\n}");
                }
                if (t.Finally is not null) code.Append(" finally ").Append(Block(t.Finally));
                return t.Catches.Any(c => c.ExceptionDeclarationOrExpression is not null) ? $"{{ {code}}}\n" : code.Append('\n').ToString();
            }
            case IUsingOperation u: return $"{{ {(u.Resources is IVariableDeclarationGroupOperation ? Statement(u.Resources) : "")}{Statement(u.Body)}}}\n";
            case IUsingDeclarationOperation u: return Statement(u.DeclarationGroup);
            case ILockOperation l: return Statement(l.Body);
            case IThrowOperation t: return $"throw {(t.Exception is null ? "$e" : Ex(t.Exception))};\n";
            default: return Ex(op) + ";\n";
        }
    }

    private string ForEachTuple(ITupleOperation tuple, string items, IForEachLoopOperation loop)
    {
        var names = tuple.Elements.Select(e => e switch
        {
            ILocalReferenceOperation l => Local(l.Local.Name), IDeclarationExpressionOperation { Expression: ILocalReferenceOperation l } => Local(l.Local.Name),
            IDiscardOperation => "", _ => throw new NotSupportedException("foreach tuple")
        }).ToArray();
        // Of a dictionary the entries are { Key, Value }; tuples are arrays.
        var target = loop.Collection.Type is INamedTypeSymbol { TypeArguments: [INamedTypeSymbol { IsTupleType: true }] } || loop.Collection is { Type: IArrayTypeSymbol { ElementType.IsTupleType: true } }
            || (loop.Collection as IConversionOperation)?.Operand.Type is IArrayTypeSymbol { ElementType.IsTupleType: true }
            ? "[" + string.Join(", ", names) + "]"
            : "{ " + string.Join(", ", new[] { "Key", "Value" }.Zip(names).Where(p => p.Second.Length > 0).Select(p => $"{p.First}: {p.Second}")) + " }";
        return $"for (const {target} of {items}) {Embedded(loop.Body)}\n";
    }

    private string Declaration(IVariableDeclarationOperation declaration) => "let " + string.Join(", ", declaration.Declarators.Select(d =>
        Local(d.Symbol.Name) + ((d.Initializer ?? declaration.Initializer) is { } i ? " = " + Ex(i.Value) : "")));

    // ---- expressions ----
    private string Args(IEnumerable<IArgumentOperation> arguments) => string.Join(", ", arguments.OrderBy(a => a.Parameter!.Ordinal).Select(Arg));

    private string Arg(IArgumentOperation argument)
    {
        var parameter = argument.Parameter!;
        if (parameter.RefKind is RefKind.Out or RefKind.Ref)
        {
            if (argument.Value is IDiscardOperation) return "{}";
            if (argument.Value is IParameterReferenceOperation { Parameter.RefKind: RefKind.Out or RefKind.Ref } same) return Local(same.Parameter.Name);
            var place = Place(argument.Value);
            return $"$ref(() => {place}, $v => {{ {place} = $v; }})";
        }
        return Ex(argument.Value);
    }

    /// <summary>Something that can be assigned to.</summary>
    private string Place(IOperation op)
    {
        switch (op)
        {
            case IDeclarationExpressionOperation { Expression: ILocalReferenceOperation local }: _hoist.Peek().Add(Local(local.Local.Name)); return Local(local.Local.Name);
            case IDeclarationExpressionOperation { Expression: IDiscardOperation } or IDiscardOperation: return Temp();
            default: return Ex(op);
        }
    }

    private static bool Is(ITypeSymbol? type, SpecialType special) => type?.SpecialType == special;
    private static ITypeSymbol? Bare(ITypeSymbol? type) => type is INamedTypeSymbol { OriginalDefinition.SpecialType: SpecialType.System_Nullable_T } n ? n.TypeArguments[0] : type;
    private static bool Integer(ITypeSymbol? type) => Bare(type)?.SpecialType is SpecialType.System_Int32 or SpecialType.System_Int64 or SpecialType.System_Int16 or SpecialType.System_Byte
        or SpecialType.System_UInt32 or SpecialType.System_UInt64 or SpecialType.System_UInt16 or SpecialType.System_SByte;
    private static bool Floating(ITypeSymbol? type) => Bare(type)?.SpecialType is SpecialType.System_Double or SpecialType.System_Single or SpecialType.System_Decimal;

    private string Default(ITypeSymbol type)
    {
        if (type.SpecialType == SpecialType.System_Boolean) return "false";
        if (type.SpecialType == SpecialType.System_Char) return "'\\0'";
        if (Integer(type) || Floating(type) && Bare(type) == type || type.TypeKind == TypeKind.Enum) return Bare(type) != type ? "null" : "0";
        if (type is INamedTypeSymbol { IsTupleType: true } tuple) return "[" + string.Join(", ", tuple.TupleElements.Select(e => Default(e.Type))) + "]";
        if (!type.IsValueType || Bare(type) != type) return "null";
        if (type.Name == "TimeSpan") return "0";
        if (type.TypeKind == TypeKind.TypeParameter) return "null";
        if (InSource(type)) { NeedType((INamedTypeSymbol)type); return $"new {TypeName((INamedTypeSymbol)type)}()"; }
        return $"$B.{type.Name}_default";
    }

    private static string Literal(object? value) => value switch
    {
        null => "null", bool b => b ? "true" : "false", string s => Quote(s), char c => Quote(c.ToString()),
        double d => double.IsPositiveInfinity(d) ? "Infinity" : double.IsNegativeInfinity(d) ? "-Infinity" : double.IsNaN(d) ? "NaN" : d.ToString("R", CultureInfo.InvariantCulture),
        IFormattable f => f.ToString(null, CultureInfo.InvariantCulture), _ => throw new NotSupportedException("literal " + value.GetType())
    };

    private static string Quote(string s)
    {
        var text = new StringBuilder("'");
        foreach (var c in s)
            text.Append(c switch { '\'' => "\\'", '\\' => "\\\\", '\n' => "\\n", '\r' => "\\r", '\t' => "\\t", _ when c < 32 || c > 126 => "\\u" + ((int)c).ToString("x4"), _ => c.ToString() });
        return text.Append('\'').ToString();
    }

    private string Text(IOperation op)
    {
        while (op is IConversionOperation { IsImplicit: true } c) op = c.Operand;
        if (op.ConstantValue is { HasValue: true, Value: not null } constant) return Quote(constant.Value is string s ? s : Convert.ToString(constant.Value, CultureInfo.InvariantCulture)!);
        var code = Ex(op);
        return op.Type switch
        {
            { SpecialType: SpecialType.System_String or SpecialType.System_Char } => op is IInterpolatedStringOperation || op is IBinaryOperation ? code : $"$s({code})",
            var t when Floating(t) => $"$d({code})",
            { TypeKind: TypeKind.Enum } e => EnumText(e, code),
            _ => $"$s({code})"
        };
    }

    public readonly SortedDictionary<string, string> Enums = new(StringComparer.Ordinal);
    private string EnumText(ITypeSymbol type, string code)
    {
        Enums[type.Name] = "{ " + string.Join(", ", type.GetMembers().OfType<IFieldSymbol>().Where(f => f.HasConstantValue).Select(f => $"{(Convert.ToInt64(f.ConstantValue) < 0 ? $"'{f.ConstantValue}'" : f.ConstantValue)}: '{f.Name}'")) + " }";
        return $"$enums.{type.Name}[{code}]";
    }

    private bool Skipped(ITypeSymbol? type) => type is not null && (skippedTypes.Contains(type.Name) || type.AllInterfaces.Any(i => skippedTypes.Contains(i.Name)));

    private string Ex(IOperation op)
    {
        if (op.ConstantValue is { HasValue: true } constant && op is not (IDefaultValueOperation or IConversionOperation { Type.IsValueType: true, Operand.ConstantValue: { HasValue: true, Value: null } }) && op.Type?.TypeKind != TypeKind.TypeParameter)
            return constant.Value is null && op.Type is { IsValueType: true } vt && Bare(vt) == vt ? Default(vt) : Literal(constant.Value);
        switch (op)
        {
            case ILiteralOperation l: return Literal(l.ConstantValue.Value);
            case IParenthesizedOperation p: return $"({Ex(p.Operand)})";
            case ILocalReferenceOperation l: return Local(l.Local.Name);
            case IParameterReferenceOperation p:
                if (p.Parameter.ContainingSymbol is IMethodSymbol { MethodKind: MethodKind.Constructor } owner && !SymbolEqualityComparer.Default.Equals(owner, _method)) return owner.ContainingType.IsRecord ? "this." + p.Parameter.Name : "this.p_" + p.Parameter.Name;
                return Local(p.Parameter.Name) + (p.Parameter.RefKind is RefKind.Out or RefKind.Ref ? ".v" : "");
            case IInstanceReferenceOperation { ReferenceKind: InstanceReferenceKind.PatternInput }: return _patternInput.Peek();
            case IInstanceReferenceOperation { ReferenceKind: InstanceReferenceKind.ImplicitReceiver }: return _initTarget.Peek();
            case IInstanceReferenceOperation: return "this";
            case IAwaitOperation a: return Ex(a.Operation);
            case IDefaultValueOperation d: return Default(d.Type!);
            case INameOfOperation n: return Literal(n.ConstantValue.Value);
            case IDiscardOperation: return Temp();
            case IDeclarationExpressionOperation: return Place(op);
            case IFieldReferenceOperation f:
                if (f.Field.ContainingType.IsTupleType) return $"{Ex(f.Instance!)}[{int.Parse((f.Field.CorrespondingTupleField ?? f.Field).Name[4..]) - 1}]";
                if (f.Field.IsStatic) { if (!InSource(f.Field)) return Outside(f.Field, []); Need(f.Field); return $"{TypeName(f.Field.ContainingType)}.{f.Field.Name}"; }
                return $"{Ex(f.Instance!)}.{f.Field.Name}";
            case IPropertyReferenceOperation p: return Property(p);
            case IArrayElementReferenceOperation a: return a.Indices[0] is IRangeOperation range ? Slice(Ex(a.ArrayReference), range, false) : Element(a.ArrayReference, a.Indices[0]);
            case IImplicitIndexerReferenceOperation i:
                return i.Argument is IRangeOperation r ? Slice(Ex(i.Instance), r, Is(i.Instance.Type, SpecialType.System_String)) : Element(i.Instance, i.Argument);
            case IInvocationOperation call: return Call(call);
            case IObjectCreationOperation creation: return Creation(creation);
            case IAnonymousObjectCreationOperation anonymous:
                return "{ " + string.Join(", ", anonymous.Initializers.Cast<ISimpleAssignmentOperation>().Select(a => $"{((IPropertyReferenceOperation)a.Target).Property.Name}: {Ex(a.Value)}")) + " }";
            case ITupleOperation tuple: return "[" + string.Join(", ", tuple.Elements.Select(Ex)) + "]";
            case IArrayCreationOperation array:
                return array.Initializer is { } values ? "[" + string.Join(", ", values.ElementValues.Select(Ex)) + "]" : $"$array({Ex(array.DimensionSizes[0])}, {Default(((IArrayTypeSymbol)array.Type!).ElementType)})";
            case ICollectionExpressionOperation collection:
            {
                var items = "[" + string.Join(", ", collection.Elements.Select(e => e is ISpreadOperation s ? $"...$it({Ex(s.Operand)})" : Ex(e))) + "]";
                return collection.Type!.Name switch { "HashSet" => $"$B.HashSet_new({items})", "Dictionary" => "$B.Dictionary_new()", _ => items };
            }
            case IBinaryOperation b: return Binary(b);
            case IUnaryOperation u:
                return u.OperatorKind switch { UnaryOperatorKind.Not => $"!{Wrap(u.Operand)}", UnaryOperatorKind.Minus => $"-{Wrap(u.Operand)}", UnaryOperatorKind.Plus => Ex(u.Operand),
                    UnaryOperatorKind.BitwiseNegation => $"~{Wrap(u.Operand)}", UnaryOperatorKind.Hat => throw new NotSupportedException("index value"), _ => throw new NotSupportedException("unary " + u.OperatorKind) };
            case IIncrementOrDecrementOperation i:
            {
                var sign = i.Kind == OperationKind.Increment ? "++" : "--";
                return i.IsPostfix ? Ex(i.Target) + sign : sign + Ex(i.Target);
            }
            case ISimpleAssignmentOperation a: return Assign(a.Target, Ex(a.Value));
            case ICompoundAssignmentOperation a:
            {
                var left = Ex(a.Target);
                if (a.OperatorKind == BinaryOperatorKind.Add && Is(a.Type, SpecialType.System_String)) return Assign(a.Target, $"$s({left}) + {Text(a.Value)}");
                return Assign(a.Target, Arithmetic(a.OperatorKind, left, Wrap(a.Value), a.Type, a.OperatorMethod));
            }
            case ICoalesceAssignmentOperation a: { var left = Ex(a.Target); return $"({left} != null ? {left} : ({Assign(a.Target, Ex(a.Value))}))"; }
            case IDeconstructionAssignmentOperation d: return Deconstruct(d);
            case ICoalesceOperation c:
            {
                var value = Temp(); var left = Ex(c.Value);
                return $"(({value} = {left}) != null ? {value} : {Ex(c.WhenNull)})";
            }
            case IConditionalOperation c: return $"({Ex(c.Condition)} ? {Ex(c.WhenTrue)} : {Ex(c.WhenFalse!)})";
            case IConditionalAccessOperation c:
            {
                if (Skipped(c.Operation.Type)) return "null";
                var value = Temp(); var left = Ex(c.Operation);
                _conditional.Push(value);
                var code = $"(({value} = {left}) == null ? null : {Ex(c.WhenNotNull)})";
                _conditional.Pop();
                return code;
            }
            case IConditionalAccessInstanceOperation: return _conditional.Peek();
            case IIsPatternOperation p: { var value = Simple(p.Value, out var set); return $"({set}{Pattern(p.Pattern, value)})"; }
            case IIsTypeOperation t: { var value = Simple(t.ValueOperand, out var set); return $"({set}{TypeTest(value, t.ValueOperand.Type, t.TypeOperand)})"; }
            case ISwitchExpressionOperation s:
            {
                var value = Simple(s.Value, out var set, true);
                var code = new StringBuilder("(" + set);
                var closed = 0;
                foreach (var arm in s.Arms)
                {
                    var test = Pattern(arm.Pattern, value) + (arm.Guard is null ? "" : " && " + Ex(arm.Guard));
                    if (test == "true") { code.Append(Ex(arm.Value)); closed = -1; break; }
                    code.Append($"{test} ? {Ex(arm.Value)}\n: ");
                }
                return code.Append(closed == 0 ? "$throw('InvalidOperationException', 'no switch arm')" : "").Append(')').ToString();
            }
            case IConversionOperation c: return Convert_(c);
            case IInterpolatedStringOperation s:
            {
                var parts = s.Parts.Select(part => part switch
                {
                    IInterpolatedStringTextOperation t => Ex(t.Text),
                    IInterpolationOperation { FormatString: { } format } i => $"$B.format({Ex(i.Expression)}, {Ex(format)})",
                    IInterpolationOperation i => Text(i.Expression), _ => throw new NotSupportedException("interpolation")
                }).ToArray();
                return parts.Length == 0 ? "''" : "(" + (parts[0].StartsWith('\'') ? "" : "'' + ") + string.Join(" + ", parts) + ")";
            }
            case IAnonymousFunctionOperation f:
            {
                var parameters = $"({Parameters(f.Symbol)}) => ";
                if (f.Body.Operations is [IReturnOperation { ReturnedValue: { } value }]) return parameters + Scoped(() => Ex(value));
                if (f.Body.Operations is [IExpressionStatementOperation { Operation: var only }, IReturnOperation { ReturnedValue: null }]) return parameters + "{ " + Scoped2(() => Ex(only)) + " }";
                _switches.Push("");
                var body = Block(f.Body);
                _switches.Pop();
                return parameters + body;
            }
            case IDelegateCreationOperation d: return Ex(d.Target);
            case IMethodReferenceOperation m:
            {
                var target = m.Method;
                if (target.MethodKind == MethodKind.LocalFunction) return Local(target.Name);
                if (!InSource(target)) return $"$a => {Outside(target, m.Instance is null ? ["$a"] : [Ex(m.Instance), "$a"])}";
                Need(target);
                return target.IsStatic ? $"{TypeName(target.ContainingType)}.{MemberName(target)}" : $"((...$a) => {Ex(m.Instance!)}.{MemberName(target)}(...$a))";
            }
            case IWithOperation w:
            {
                var copy = Temp();
                _initTarget.Push(copy);
                var code = $"({copy} = $copy({Ex(w.Operand)}){string.Concat(w.Initializer.Initializers.Select(i => ", " + Ex(i)))}, {copy})";
                _initTarget.Pop();
                return code;
            }
            case IThrowOperation t: return $"$raise({Ex(t.Exception!)})";
            case ITranslatedQueryOperation q: return Ex(q.Operation);
            case IObjectOrCollectionInitializerOperation: throw new NotSupportedException("nested initializer");
            case ITypeOfOperation t: return Quote(t.TypeOperand.Name);
            case IMemberInitializerOperation m: return Members(Ex(m.InitializedMember), m.Initializer);
            case IExpressionStatementOperation e: return Ex(e.Operation);
            default: throw new NotSupportedException($"{op.Kind} {op.Syntax.ToString()[..Math.Min(80, op.Syntax.ToString().Length)]}");
        }
    }

    private string Wrap(IOperation op) { var code = Ex(op); return op is IBinaryOperation or IUnaryOperation or ISimpleAssignmentOperation && op.ConstantValue is { HasValue: false } ? $"({code})" : code; }

    /// <summary>A value read more than once: a local as it is, anything else into a temporary.</summary>
    private string Simple(IOperation op, out string set, bool inArms = false)
    {
        var code = Ex(op);
        if (op is ILocalReferenceOperation or IParameterReferenceOperation { Parameter.RefKind: RefKind.None }) { set = ""; return code; }
        var value = Temp(); set = $"{value} = {code}, "; return value;
    }

    private string Element(IOperation instance, IOperation index)
    {
        var target = Ex(instance);
        if (index is IUnaryOperation { OperatorKind: UnaryOperatorKind.Hat } hat) return target.All(c => char.IsLetterOrDigit(c) || c is '$' or '_' or '.') ? $"{target}[{target}.length - {Wrap(hat.Operand)}]" : $"$last({target}, {Ex(hat.Operand)})";
        while (index is IConversionOperation { IsImplicit: true } c && c.Type?.Name == "Index") index = c.Operand;
        return $"{target}[{Ex(index)}]";
    }

    private string Slice(string target, IRangeOperation range, bool text)
    {
        string Bound(IOperation? bound) => bound switch
        {
            null => "null", IUnaryOperation { OperatorKind: UnaryOperatorKind.Hat } hat => $"-{Wrap(hat.Operand)}", IConversionOperation { Type.Name: "Index" } c => Bound(c.Operand), _ => Ex(bound)
        };
        var end = range.RightOperand is IUnaryOperation { OperatorKind: UnaryOperatorKind.Hat } || range.RightOperand is IConversionOperation { Operand: IUnaryOperation { OperatorKind: UnaryOperatorKind.Hat } };
        var start = range.LeftOperand is IUnaryOperation { OperatorKind: UnaryOperatorKind.Hat } || range.LeftOperand is IConversionOperation { Operand: IUnaryOperation { OperatorKind: UnaryOperatorKind.Hat } };
        return start || end ? $"$slice({target}, {Bound(range.LeftOperand)}, {Bound(range.RightOperand)}, {(start ? "true" : "false")}, {(end ? "true" : "false")})"
            : range.RightOperand is null ? $"{target}.slice({(range.LeftOperand is null ? "0" : Bound(range.LeftOperand))})"
            : $"{target}.slice({(range.LeftOperand is null ? "0" : Bound(range.LeftOperand))}, {Bound(range.RightOperand)})";
    }

    private string Assign(IOperation target, string value)
    {
        if (target is IPropertyReferenceOperation { Property.IsIndexer: true } indexer && !Array_(indexer.Instance!.Type))
            return $"{Ex(indexer.Instance!)}.set({Ex(indexer.Arguments[0].Value)}, {value})";
        return $"{Place(target)} = {value}";
    }

    private static bool Array_(ITypeSymbol? type) => type is IArrayTypeSymbol || type?.Name is "List" or "IReadOnlyList" or "IList" or "Span" or "ReadOnlySpan" or "MatchCollection" or "CaptureCollection" or "String";

    private string Deconstruct(IDeconstructionAssignmentOperation d)
    {
        var value = Temp();
        var tuple = d.Target is IDeclarationExpressionOperation e ? (ITupleOperation)e.Expression : (ITupleOperation)d.Target;
        var result = $"({value} = {Ex(d.Value)}";
        var positions = d.Value.Type is { IsTupleType: true } ? null : Bare(d.Value.Type)?.Name == "KeyValuePair" ? new[] { "Key", "Value" }
            : (Bare(d.Value.Type) as INamedTypeSymbol)?.InstanceConstructors.First(c => c.Parameters.Length == tuple.Elements.Length).Parameters.Select(p => p.Name).ToArray();
        for (var i = 0; i < tuple.Elements.Length; i++)
        {
            if (tuple.Elements[i] is IDiscardOperation) continue;
            var place = d.Target is IDeclarationExpressionOperation && tuple.Elements[i] is ILocalReferenceOperation local ? Hoisted(local) : Place(tuple.Elements[i]);
            result += $", {place} = {value}{(positions is null ? $"[{i}]" : "." + positions[i])}";
        }
        return result + ")";
    }
    private string Hoisted(ILocalReferenceOperation local) { _hoist.Peek().Add(Local(local.Local.Name)); return Local(local.Local.Name); }

    private string Property(IPropertyReferenceOperation p)
    {
        var property = p.Property;
        if (property.IsStatic)
        {
            if (!InSource(property)) return Outside(property, []);
            Need(property); return $"{TypeName(property.ContainingType)}.{property.Name}";
        }
        var instance = Ex(p.Instance!);
        if (property.ContainingType.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T) return property.Name == "HasValue" ? $"({instance} != null)" : instance;
        if (InSource(property)) { Need(property); return property.IsIndexer ? $"{instance}.$item({Args(p.Arguments)})" : $"{instance}.{property.Name}"; }
        if (property.ContainingType.IsAnonymousType) return $"{instance}.{property.Name}";
        if (property.IsIndexer) return Array_(p.Instance!.Type) ? $"{instance}[{Ex(p.Arguments[0].Value)}]" : $"{instance}.item({Ex(p.Arguments[0].Value)})";
        if (property.Name == "Length" && (Is(property.ContainingType, SpecialType.System_String) || property.ContainingType.Name is "Array" or "Span" or "ReadOnlySpan")) return instance + ".length";
        if (property.Name == "Count" && property.ContainingType.Name is "List" or "MatchCollection") return instance + ".length";
        if (property.ContainingType.Name is "KeyValuePair" or "Match" or "Group" or "Capture") return $"{instance}.{property.Name}";
        if (property.ContainingType.Name == "Task" && property.Name == "Result") return instance;
        if (Skipped(property.ContainingType)) return "null";
        return Outside(property, [instance]);
    }

    /// <summary>A .NET member: $B.Type_Name(instance, arguments...), or a value for a static property.</summary>
    private string Outside(ISymbol member, IReadOnlyList<string> arguments)
    {
        var type = member.ContainingType.Name;
        var name = $"{type}_{member.Name}";
        External[name] = member.OriginalDefinition.ToDisplayString();
        return member is IFieldSymbol or IPropertySymbol { IsStatic: true } ? "$B." + name : $"$B.{name}({string.Join(", ", arguments)})";
    }

    private string Call(IInvocationOperation call)
    {
        var method = call.TargetMethod;
        if (Skipped(method.ContainingType) || method.IsExtensionMethod && Skipped(method.Parameters[0].Type)) return "null";
        if (method.MethodKind == MethodKind.DelegateInvoke) return $"{Ex(call.Instance!)}({Args(call.Arguments)})";
        if (method.MethodKind == MethodKind.LocalFunction) return $"{Local(method.Name)}({Args(call.Arguments)})";
        if (method.MethodKind == MethodKind.Constructor) { Need(method); NeedType(method.ContainingType); return Is(method.ContainingType, SpecialType.System_Object) || !InSource(method.ContainingType) ? "null" : $"{(call.Instance is null ? "this" : "this")}.{Constructor(method)}({Args(call.Arguments)})"; }
        if (InSource(method))
        {
            Need(method);
            return $"{(method.IsStatic ? TypeName(method.ContainingType) : Ex(call.Instance!))}.{MemberName(method)}({Args(call.Arguments)})";
        }
        if (method.ContainingType.Name is "Task" or "ValueTask" or "Task`1") return method.Name switch
        {
            "FromResult" or "WhenAll" => Ex(call.Arguments[0].Value), "WaitAsync" or "ConfigureAwait" => Ex(call.Instance!), "Run" => $"({Ex(call.Arguments[0].Value)})()", _ => "null"
        };
        // Try... returns undefined for "no": one lookup, and the out variable gets its default.
        if (method.Parameters.LastOrDefault() is { RefKind: RefKind.Out } result)
        {
            var inputs = call.Arguments.OrderBy(a => a.Parameter!.Ordinal).ToList();
            var args = inputs.Where(a => a.Parameter!.RefKind != RefKind.Out).Select(a => Ex(a.Value)).ToList();
            if (call.Instance is not null) args.Insert(0, Ex(call.Instance));
            var place = Place(inputs[^1].Value);
            var kind = Integer(result.Type) ? "_" + Bare(result.Type)!.Name : "";
            var fallback = Default(method.OriginalDefinition.Parameters[^1].Type is ITypeParameterSymbol ? result.Type : result.Type);
            _ = kind;
            return $"(({place} = {Outside(method, args)}) !== undefined || ({place} = {fallback}, false))";
        }
        if (method.Name == "GetValueOrDefault" && method.ContainingType.Name == "Nullable") return $"$or({Ex(call.Instance!)}, {(call.Arguments.Length > 0 ? Ex(call.Arguments[0].Value) : Default(Bare(call.Instance!.Type)!))})";
        var values = call.Arguments.OrderBy(a => a.Parameter!.Ordinal).Select(Arg).ToList();
        // Overloads that only differ in what a number means.
        string? Named(string parameter) => call.Arguments.FirstOrDefault(a => a.Parameter!.Name == parameter) is { } argument ? Arg(argument) : null;
        if (method.Name is "IndexOf" or "LastIndexOf" && Is(method.ContainingType, SpecialType.System_String)) values = [values[0], Named("startIndex") ?? "0", Named("comparisonType") ?? "4"];
        if (method.Name == "Split" && Is(method.ContainingType, SpecialType.System_String)) values = [values[0], Named("options") ?? "0", Named("count") ?? "0"];
        if (method.Name == "Round" && Named("mode") is not null) return $"$B.Math_RoundMode({string.Join(", ", values)})";
        if (call.Instance is not null) values.Insert(0, Ex(call.Instance));
        if (method.Name == "GetValueOrDefault" && method.Arity >= 0 && call.Arguments.Length == 2 && method.TypeArguments.Length == 2 && method.TypeArguments[1] is { IsValueType: true } v) values.Add(Default(v));
        if (method.Name is "FirstOrDefault" or "LastOrDefault" or "SingleOrDefault" && method.TypeArguments[0] is { IsValueType: true } item)
        { while (values.Count < 2) values.Add("null"); values.Add(Default(item)); }
        if (method.Name is "OfType" or "Cast" && method.ContainingType.Name == "Enumerable")
            return method.Name == "Cast" ? values[0] : $"$it({values[0]}).filter($x => {TypeTest("$x", null, method.TypeArguments[0])})";
        if (method.Name == "ToString" && call.Instance is { } self && call.Arguments.Length == 0) return Text(self);
        if (method.Name == "ToString" && call.Instance is not null) return $"$B.format({values[0]}, {(Is(method.Parameters[0].Type, SpecialType.System_String) ? values[1] : "null")})";
        if (method.Name is "Select" or "SelectMany" or "Where" && call.Arguments[1].Parameter!.Type is INamedTypeSymbol { TypeArguments.Length: 3 }) return $"$B.Enumerable_{method.Name}Index({string.Join(", ", values)})";
        if (method.Name is "Max" or "Min" or "Sum" or "Average" && method.ContainingType.Name == "Enumerable" && call.Arguments.Length == 1) return $"$B.Enumerable_{method.Name}({values[0]}, $x => $x)";
        return Outside(method, values);
    }

    private string Creation(IObjectCreationOperation creation)
    {
        var type = (INamedTypeSymbol)creation.Type!;
        string code;
        if (type.Name == "Nullable") return Ex(creation.Arguments[0].Value);
        if (InSource(type))
        {
            NeedType(type);
            if (creation.Constructor is { IsImplicitlyDeclared: true, Parameters.Length: 0 } implicitCtor) { ImplicitConstructor(type, implicitCtor); }
            else Need(creation.Constructor!);
            code = $"new {TypeName(type)}().{Constructor(creation.Constructor!)}({Args(creation.Arguments)})";
        }
        else if (type.AllInterfaces.Any(i => i.Name == "ISerializable") && type.Name.EndsWith("Exception")) code = $"$error('{type.Name}', {(creation.Arguments.Length > 0 ? Args(creation.Arguments) : "''")})";
        else if (type.Name is "Regex") code = $"new $B.Regex({Args(creation.Arguments)})";
        else { External[type.Name + "_new"] = creation.Constructor!.OriginalDefinition.ToDisplayString(); code = $"$B.{type.Name}_new({Args(creation.Arguments)})"; }
        return creation.Initializer is null || creation.Initializer.Initializers.Length == 0 ? code : Members(code, creation.Initializer);
    }

    private void ImplicitConstructor(INamedTypeSymbol type, IMethodSymbol ctor)
    {
        if (!_seen.Add(ctor.OriginalDefinition)) return;
        var saved = (_hoist, _conditional, _patternInput, _initTarget, _switches, _temp, _method);
        Begin(ctor);
        _hoist.Push([]);
        var body = new StringBuilder();
        foreach (var member in type.OriginalDefinition.GetMembers().Where(m => !m.IsStatic && !m.IsImplicitlyDeclared))
        {
            var node = member.DeclaringSyntaxReferences[0].GetSyntax();
            if (member is IFieldSymbol field) body.Append($"this.{field.Name} = {((node as VariableDeclaratorSyntax)?.Initializer is { } v ? Initializer(v) : Default(field.Type))};\n");
            else if (member is IPropertySymbol property && node is PropertyDeclarationSyntax { ExpressionBody: null } p && p.AccessorList!.Accessors.All(a => a.Body is null && a.ExpressionBody is null))
                body.Append($"this.{property.Name} = {(p.Initializer is { } i ? Initializer(i) : Default(property.Type))};\n");
        }
        // (An abstract base with nothing but automatic properties.)
        for (var parent = type.BaseType; parent is not null && InSource(parent); parent = parent.BaseType)
            foreach (var property in parent.GetMembers().OfType<IPropertySymbol>().Where(p => !p.IsStatic && !p.IsAbstract && p.DeclaringSyntaxReferences[0].GetSyntax() is PropertyDeclarationSyntax { ExpressionBody: null }))
                body.Append($"this.{property.Name} = {((property.DeclaringSyntaxReferences[0].GetSyntax() as PropertyDeclarationSyntax)!.Initializer is { } i ? Initializer(i) : Default(property.Type))};\n");
        var names = _hoist.Pop();
        Bucket(type)[Constructor(ctor)] = $"{TypeName(type)}.prototype.{Constructor(ctor)} = function () {{\n{(names.Count > 0 ? $"let {string.Join(", ", names)};\n" : "")}{body}return this;\n}};";
        (_hoist, _conditional, _patternInput, _initTarget, _switches, _temp, _method) = saved;
    }

    private string Members(string code, IObjectOrCollectionInitializerOperation initializer)
    {
        var target = Temp();
        _initTarget.Push(target);
        var steps = initializer.Initializers.Select(i => i switch
        {
            IInvocationOperation { TargetMethod.Name: "Add" } add when !InSource(add.TargetMethod) => add.Arguments.Length == 2 ? $"{target}.set({Args(add.Arguments)})" : $"$add({target}, {Args(add.Arguments)})",
            _ => Ex(i)
        }).ToList();
        _initTarget.Pop();
        return $"({target} = {code}, {string.Join(", ", steps)}, {target})";
    }

    private string Binary(IBinaryOperation b)
    {
        var (left, right) = (b.LeftOperand, b.RightOperand);
        switch (b.OperatorKind)
        {
            case BinaryOperatorKind.ConditionalAnd: return $"{Paren(left)} && {Paren(right)}";
            case BinaryOperatorKind.ConditionalOr: return $"({Ex(left)} || {Ex(right)})";
            case BinaryOperatorKind.Add when Is(b.Type, SpecialType.System_String): return $"({Text(left)} + {Text(right)})";
            case BinaryOperatorKind.Equals or BinaryOperatorKind.NotEquals:
            {
                var type = Bare(left.Type is null || left.ConstantValue is { HasValue: true, Value: null } ? right.Type : left.Type);
                var literalNull = left.ConstantValue is { HasValue: true, Value: null } || right.ConstantValue is { HasValue: true, Value: null };
                var plain = literalNull || type is null || type.SpecialType is not SpecialType.None and not SpecialType.System_Object || type.TypeKind == TypeKind.Enum || type.Name == "TimeSpan"
                    || b.OperatorMethod is null && type is not { IsTupleType: true };
                return plain ? $"({Ex(left)} {(b.OperatorKind == BinaryOperatorKind.Equals ? "==" : "!=")} {Ex(right)})" : $"{(b.OperatorKind == BinaryOperatorKind.Equals ? "" : "!")}$eq({Ex(left)}, {Ex(right)})";
            }
            case BinaryOperatorKind.LessThan or BinaryOperatorKind.LessThanOrEqual or BinaryOperatorKind.GreaterThan or BinaryOperatorKind.GreaterThanOrEqual:
            {
                var sign = b.OperatorKind switch { BinaryOperatorKind.LessThan => "<", BinaryOperatorKind.LessThanOrEqual => "<=", BinaryOperatorKind.GreaterThan => ">", _ => ">=" };
                return b.IsLifted ? $"$compare({Ex(left)}, '{sign}', {Ex(right)})" : $"({Ex(left)} {sign} {Ex(right)})";
            }
        }
        if (b.IsLifted) return $"$lift({Ex(left)}, {Ex(right)}, ($l, $r) => {Arithmetic(b.OperatorKind, "$l", "$r", b.Type, b.OperatorMethod)})";
        return Arithmetic(b.OperatorKind, Wrap(left), Wrap(right), b.Type, b.OperatorMethod);
    }

    private string Paren(IOperation op) { var code = Ex(op); return op is IBinaryOperation { OperatorKind: BinaryOperatorKind.ConditionalAnd } || op is not IConditionalOperation ? code : $"({code})"; }

    private string Arithmetic(BinaryOperatorKind kind, string left, string right, ITypeSymbol? type, IMethodSymbol? method)
    {
        if (method is not null && method.ContainingType is { SpecialType: SpecialType.None, Name: not "TimeSpan" and not "Decimal" } owner && owner.TypeKind != TypeKind.Enum) return Outside(method, [left, right]);
        var sign = kind switch
        {
            BinaryOperatorKind.Add => "+", BinaryOperatorKind.Subtract => "-", BinaryOperatorKind.Multiply => "*", BinaryOperatorKind.Divide => "/", BinaryOperatorKind.Remainder => "%",
            BinaryOperatorKind.And => "&", BinaryOperatorKind.Or => "|", BinaryOperatorKind.ExclusiveOr => "^", BinaryOperatorKind.LeftShift => "<<", BinaryOperatorKind.RightShift => ">>",
            _ => throw new NotSupportedException("operator " + kind)
        };
        if (Is(type, SpecialType.System_Boolean)) return sign switch { "|" => $"!!({left} | {right})", "&" => $"!!({left} & {right})", _ => $"({left} !== {right})" };
        return kind == BinaryOperatorKind.Divide && Integer(type) ? $"Math.trunc({left} / {right})" : $"({left} {sign} {right})";
    }

    private string Convert_(IConversionOperation c)
    {
        var (from, to) = (Bare(c.Operand.Type), Bare(c.Type));
        if (c.OperatorMethod is { } method && !c.Conversion.IsNumeric)
        {
            if (method.ContainingType.Name is "String" or "Span" or "ReadOnlySpan" or "Memory" or "ReadOnlyMemory" or "Decimal" or "Index") return Ex(c.Operand);
            return InSource(method) ? $"{TypeName(method.ContainingType)}.{MemberName(method)}({Ex(c.Operand)})" : $"$B.{method.ContainingType.Name}_from({Ex(c.Operand)})";
        }
        var code = Ex(c.Operand);
        if (c.IsTryCast) { var value = Temp(); return $"({value} = {code}, {TypeTest(value, c.Operand.Type, c.Type!)} ? {value} : null)"; }
        if (Is(from, SpecialType.System_Char) && (Integer(to) || Floating(to))) return $"{code}.charCodeAt(0)";
        if (Is(to, SpecialType.System_Char) && Integer(from)) return $"String.fromCharCode({code})";
        if (Integer(to) && Floating(from)) return $"Math.trunc({code})";
        return code;
    }

    // ---- patterns ----
    private string TypeTest(string value, ITypeSymbol? from, ITypeSymbol to)
    {
        to = Bare(to)!;
        if (from is not null && !Is(from, SpecialType.System_Object) && compilation.HasImplicitConversion(Bare(from), to)) return from.IsValueType && Bare(from) == from ? "true" : $"{value} != null";
        if (Integer(to)) return $"Number.isInteger({value})";
        if (Floating(to)) return $"typeof {value} === 'number'";
        switch (to.SpecialType)
        {
            case SpecialType.System_String: return $"typeof {value} === 'string'";
            case SpecialType.System_Boolean: return $"typeof {value} === 'boolean'";
            case SpecialType.System_Object: return $"{value} != null";
        }
        if (to is IArrayTypeSymbol || to.Name is "List" or "IEnumerable" or "IReadOnlyList" or "IList" or "ICollection" or "IReadOnlyCollection") return $"Array.isArray({value})";
        if (to.Name is "Dictionary" or "IDictionary" or "IReadOnlyDictionary") return $"({value} instanceof $B.Dictionary)";
        if (to.TypeKind == TypeKind.Enum) return $"typeof {value} === 'number'";
        if (InSource(to))
        {
            if (to.TypeKind == TypeKind.Interface) return $"({value} != null && {value}.$is === '{to.Name}')";
            NeedType((INamedTypeSymbol)to); return $"({value} instanceof {TypeName((INamedTypeSymbol)to)})";
        }
        if (to.Name.EndsWith("Exception")) return $"$isError({value}, '{to.Name}')";
        External[to.Name + " (class)"] = to.ToDisplayString();
        return $"({value} instanceof $B.{to.Name})";
    }

    private string Pattern(IPatternOperation pattern, string value)
    {
        switch (pattern)
        {
            case IDiscardPatternOperation: return "true";
            case IConstantPatternOperation c:
            {
                var constant = Ex(c.Value);
                return constant == "null" ? $"{value} == null" : $"{value} === {constant}";
            }
            case INegatedPatternOperation n: { var inner = Pattern(n.Pattern, value); return inner.EndsWith(" == null") && !inner.Contains('&') && !inner.Contains('|') ? inner[..^8] + " != null" : $"!({inner})"; }
            case IBinaryPatternOperation b: return $"({Pattern(b.LeftPattern, value)} {(b.OperatorKind == BinaryOperatorKind.Or ? "||" : "&&")} {Pattern(b.RightPattern, value)})";
            case IRelationalPatternOperation r:
            {
                var sign = r.OperatorKind switch { BinaryOperatorKind.LessThan => "<", BinaryOperatorKind.LessThanOrEqual => "<=", BinaryOperatorKind.GreaterThan => ">", _ => ">=" };
                return $"({value} != null && {value} {sign} {Ex(r.Value)})";
            }
            case ITypePatternOperation t: return TypeTest(value, t.InputType, t.MatchedType);
            case IDeclarationPatternOperation d:
            {
                var test = d.MatchesNull || d.MatchedType is null ? "true" : TypeTest(value, d.InputType, d.MatchedType);
                return d.DeclaredSymbol is null ? test : test == "true" ? $"({Declare(d.DeclaredSymbol)} = {value}, true)" : $"({test} && ({Declare(d.DeclaredSymbol)} = {value}, true))";
            }
            case IRecursivePatternOperation r:
            {
                var tests = new List<string>();
                var type = TypeTest(value, r.InputType, r.MatchedType);
                if (type != "true") tests.Add(type);
                for (var i = 0; i < r.DeconstructionSubpatterns.Length; i++)
                {
                    var part = Temp();
                    System.Collections.Immutable.ImmutableArray<IParameterSymbol>? names = r.MatchedType.IsTupleType ? null : (r.MatchedType as INamedTypeSymbol)!.InstanceConstructors.First(c => c.Parameters.Length == r.DeconstructionSubpatterns.Length).Parameters;
                    tests.Add($"({part} = {value}{(names is null ? $"[{i}]" : "." + names.Value[i].Name)}, {Pattern(r.DeconstructionSubpatterns[i], part)})");
                }
                foreach (var sub in r.PropertySubpatterns)
                {
                    _patternInput.Push(value);
                    var member = Ex(sub.Member);
                    _patternInput.Pop();
                    var part = Temp();
                    tests.Add($"({part} = {member}, {Pattern(sub.Pattern, part)})");
                }
                if (r.DeclaredSymbol is not null) tests.Add($"({Declare(r.DeclaredSymbol)} = {value}, true)");
                return tests.Count == 0 ? "true" : "(" + string.Join(" && ", tests) + ")";
            }
            case IListPatternOperation l:
            {
                var slice = l.Patterns.ToList().FindIndex(p => p is ISlicePatternOperation);
                var tests = new List<string> { $"{value} != null", slice < 0 ? $"{value}.length === {l.Patterns.Length}" : $"{value}.length >= {l.Patterns.Length - 1}" };
                for (var i = 0; i < l.Patterns.Length; i++)
                {
                    var part = Temp();
                    if (l.Patterns[i] is ISlicePatternOperation s) { if (s.Pattern is not null) tests.Add($"({part} = {value}.slice({i}, {value}.length - {l.Patterns.Length - 1 - i}), {Pattern(s.Pattern, part)})"); }
                    else tests.Add($"({part} = {value}[{(slice >= 0 && i > slice ? $"{value}.length - {l.Patterns.Length - i}" : i)}], {Pattern(l.Patterns[i], part)})");
                }
                return "(" + string.Join(" && ", tests) + ")";
            }
            default: throw new NotSupportedException("pattern " + pattern.Kind);
        }
    }

    private string Declare(ISymbol symbol) { _hoist.Peek().Add(Local(symbol.Name)); return Local(symbol.Name); }
}
