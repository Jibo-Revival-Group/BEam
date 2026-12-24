using System.Collections;
using System.Reflection;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace PortNlu;

/// <summary>The data BEefy's engine reads, taken from the published BEefy itself and cut down to what a "Hey Jibo" turn can use.</summary>
internal static class Data
{
    private const BindingFlags Any = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;
    private static readonly JsonSerializerOptions Json = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static void Write(string published, string output, Func<string, string, bool> uses)
    {
        AppContext.SetData("APP_CONTEXT_BASE_DIRECTORY", Path.GetFullPath(published) + "/"); // where BEefy looks for its Content folder
        var infrastructure = Assembly.LoadFrom(Path.Combine(Path.GetFullPath(published), "Jibo.Cloud.Infrastructure.dll"));
        var application = Assembly.LoadFrom(Path.Combine(Path.GetFullPath(published), "Jibo.Cloud.Application.dll"));
        var files = (IReadOnlyDictionary<string, string>)Instance(application, "NativeConversationResources").Get("Files")!;

        // Replies written in BEefy's code, and the original ones it imports at start.
        var catalog = infrastructure.GetType("Jibo.Cloud.Infrastructure.Content.InMemoryJiboExperienceContentRepository")!.GetField("Catalog", Any)!.GetValue(null)!;
        var replies = new JsonObject();
        foreach (var property in catalog.GetType().GetProperties().Where(p => uses(catalog.GetType().Name, p.Name)))
            replies[property.Name] = Bare(JsonSerializer.SerializeToNode(property.GetValue(catalog), Json));

        JsonNode Loaded(string loader, string dto, string file) => JsonSerializer.SerializeToNode(JsonSerializer.Deserialize(
            File.ReadAllText(Path.Combine(published, "Content", file)), infrastructure.GetType($"Jibo.Cloud.Infrastructure.{loader}+{dto}")!.MakeArrayType(), new JsonSerializerOptions(JsonSerializerDefaults.Web)), Json)!;

        // Scripted replies: one line of mims.txt each, read when it is needed.
        const string mims = "packages/skills/resources/mims/";
        var lines = new StringBuilder(); var index = new JsonObject(); var at = 0;
        foreach (var (path, text) in files.Where(f => (f.Key.StartsWith(mims + "chitchat/") || f.Key.StartsWith(mims + "report/en-us/")) && f.Key.EndsWith(".mim")))
        {
            var mim = JsonNode.Parse(text)!.AsObject();
            var line = new JsonObject
            {
                ["mim_type"] = mim["mim_type"]?.DeepClone(), ["rule_name"] = mim["rule_name"]?.DeepClone(),
                ["prompts"] = new JsonArray(mim["prompts"]!.AsArray().Select(p => (JsonNode)Prompt(p!.AsObject())).ToArray())
            };
            foreach (var key in line.Where(p => p.Value is null).Select(p => p.Key).ToArray()) line.Remove(key);
            var json = line.ToJsonString(Json) + "\n"; var length = Encoding.UTF8.GetByteCount(json);
            index[path[mims.Length..]] = new JsonArray(at, length); at += length; lines.Append(json);
        }
        // Every fixed line by its words alone, to give it its performance back: "\nwords\tMIM\tprompt" each, searched as text (reading all MIMs takes Jibo seconds).
        var prompts = files.Where(f => f.Key.StartsWith(mims + "chitchat/") && f.Key.EndsWith(".mim")).ToDictionary(f => Path.GetFileNameWithoutExtension(f.Key), f => JsonNode.Parse(f.Value)!["prompts"]!.AsArray().Select(p => (string?)p!["prompt"]).ToArray());
        var performed = (Lazy<IReadOnlyDictionary<string, (string MimId, string? PromptId, string Esml)>>)application.GetType("Jibo.Cloud.Application.Services.NativeScriptedReplies")!.GetField("LinesByWords", Any)!.GetValue(null)!;
        var words = string.Concat(performed.Value.Select(l => $"\n{l.Key}\t{l.Value.MimId}\t{Array.IndexOf(prompts[l.Value.MimId], l.Value.Esml)}")) + "\n";

        // The replies BEefy imports from its own copies of the MIMs: a line per MIM as well.
        var imported = new JsonObject();
        foreach (var (name, list) in replies["MimReplies"]!.AsObject())
        {
            var json = list!.ToJsonString(Json) + "\n"; var length = Encoding.UTF8.GetByteCount(json);
            imported[name] = new JsonArray(at, length); at += length; lines.Append(json);
        }
        replies["MimReplies"] = imported;
        File.WriteAllText(Path.Combine(output, "mims.txt"), lines.ToString());

        var manifests = new JsonObject();
        foreach (var (path, text) in files.Where(f => f.Key.StartsWith("packages/gateway/resources/skills/") && f.Key.EndsWith("_manifest.json")))
        {
            var manifest = Only(JsonNode.Parse(text)!.AsObject(), "id", "onRobot", "intents");
            manifest["intents"] = new JsonArray(manifest["intents"]!.AsArray().Select(i => (JsonNode)Only(i!.AsObject(), "name", "entities", "memo")).ToArray());
            manifests[path] = manifest;
        }
        var lists = new JsonObject(files.Where(f => f.Key.Contains("/semi_specific_categories/") && f.Key.EndsWith(".csv")).Select(f => KeyValuePair.Create(f.Key, (JsonNode?)f.Value)));
        Save("data.json", new JsonObject
        {
            ["catalog"] = replies,
            ["holidays"] = Loaded("Holidays.HolidayCountdownCatalogLoader", "HolidayCountdownCatalogEntryDto", "HolidayCountdownCatalog.json"),
            ["units"] = Loaded("Conversions.MeasurementConversionCatalogLoader", "MeasurementUnitDto", "MeasurementConversionCatalog.json"),
            ["mims"] = index, ["lines"] = words, ["manifests"] = manifests, ["lists"] = lists
        });
        Save("grammar.json", Grammar(application));
        // Sound-alikes, as BEefy ships them (NativeGrammar and EquivalentWordLexicon read them differently).
        File.WriteAllText(Path.Combine(output, "eq_words.txt"), files["packages/nlu/resources/data/eq_words.txt"].Replace("\r", ""));

        void Save(string name, JsonNode node) => File.WriteAllText(Path.Combine(output, name), node.ToJsonString(Json) + "\n");
    }

    private static object Instance(Assembly assembly, string type) => assembly.GetType("Jibo.Cloud.Application.Services." + type)!.GetProperty("Instance", Any)!.GetValue(null)!;
    private static object? Get(this object target, string name) => target.GetType().GetProperty(name, Any) is { } p ? p.GetValue(target) : target.GetType().GetField(name, Any)!.GetValue(target);
    private static JsonObject Only(JsonObject source, params string[] keys) => new(source.Where(p => keys.Contains(p.Key) && p.Value is not null && !(p.Value is JsonValue v && v.TryGetValue<string>(out var s) && s.Length == 0)).Select(p => KeyValuePair.Create(p.Key, p.Value?.DeepClone())));

    private static JsonObject Prompt(JsonObject source)
    {
        var prompt = Only(source, "condition", "prompt", "prompt_id", "prompt_sub_category", "weight");
        prompt["prompt"] ??= ""; // some prompts are empty on purpose, and BEefy reads them all
        if (prompt["weight"] is JsonValue w && w.TryGetValue<double>(out var weight) && weight == 1) prompt.Remove("weight");
        return prompt;
    }

    // Nulls and the usual weight go without saying (nlu/index.js puts them back).
    private static JsonNode? Bare(JsonNode? node)
    {
        if (node is JsonObject o)
        {
            foreach (var key in o.Where(p => p.Value is null || p.Key == "Weight" && p.Value.GetValue<double>() == 1).Select(p => p.Key).ToArray()) o.Remove(key);
            foreach (var pair in o) Bare(pair.Value);
        }
        if (node is JsonArray a) foreach (var item in a) Bare(item);
        return node;
    }

    /// <summary>
    /// The grammars that hear a fresh "Hey Jibo" turn (NativeGrammar.Parse with rule "launch"), read by BEefy's own reader and made
    /// ready for nlu/grammar.js: a node is [kind, payload, tags, cost] with empty ends left out, references point at a rule's number,
    /// and a bracket expression ([c|w|(sh)ould]) is the number of its list of words.
    /// </summary>
    private static JsonObject Grammar(Assembly application)
    {
        var grammar = Instance(application, "NativeGrammar");
        IDictionary Part(string name) => (IDictionary)grammar.Get(name)!;
        var (grammars, factories, words, shared, equivalents) = (Part("_grammars"), Part("_factories"), Part("_words"), Part("_shared"), Part("_equivalents"));
        var rules = new JsonArray(); var ruleAt = new Dictionary<(object, string), int>(); var open = new Queue<(object Grammar, object Node, int At)>();
        var vocabulary = new Dictionary<string, int>(); var classes = new Dictionary<string, int>(); var lists = new JsonObject();
        var tokenize = grammar.GetType().GetMethod("Tokenize", Any)!;
        string[] Tokens(string text) => (string[])tokenize.Invoke(null, [text])!;

        int Rule(object g, string name, object node)
        {
            if (ruleAt.TryGetValue((g, name), out var at)) return at;
            ruleAt[(g, name)] = at = rules.Count; rules.Add(null); open.Enqueue((g, node, at));
            return at;
        }
        object? Find(object g, string name) { var nodes = (IDictionary)g.Get("Nodes")!; return nodes.Contains(name) ? nodes[name] : null; }

        JsonArray Reference(object g, string name)
        {
            if (name == "w") return ["w", null];
            if (name is "LOOPMEMBER" or "loopmember" or "factory:loop_member" && Find(g, name) is null) return ["name", (bool)g.Get("Equivalent")! ? 1 : 0];
            var factory = name.StartsWith("factory:");
            var reference = factory ? name[8..] : name.StartsWith("handle:") ? name[7..] : name;
            if (factory && words.Contains(reference))
            {
                if (!lists.ContainsKey(reference))
                    lists[reference] = "\n" + string.Join('\n', ((IDictionary)words[reference]!).Values.Cast<string[][]>().SelectMany(group => group).Select(w => string.Join(' ', w))) + "\n";
                return ["list", new JsonArray(reference, (bool)g.Get("Equivalent")! ? 1 : 0)];
            }
            var owner = factory && factories.Contains(reference) ? factories[reference]! : g;
            var target = factory ? Find(owner, "TopRule") : Find(owner, reference) ?? (shared.Contains(reference) ? shared[reference] : null);
            return target is null ? ["never", null] : ["ref", new JsonArray(Rule(owner, factory ? "TopRule" : reference, target), reference)];
        }
        JsonArray Node(object g, object node)
        {
            var (type, value) = ((string)node.Get("Type")!, (string)node.Get("Value")!);
            JsonArray Children() => new(((IEnumerable)node.Get("Children")!).Cast<object>().Select(c => (JsonNode)Node(g, c)).ToArray());
            int Number(Dictionary<string, int> table, string key) => table.TryGetValue(key, out var n) ? n : table[key] = table.Count;
            var made = type switch
            {
                "lit" when Tokens(value) is { Length: > 0 } literal => new JsonArray((bool)g.Get("Equivalent")! ? "like" : "lit", new JsonArray(literal.Select(w => (JsonNode)Number(vocabulary, w)).ToArray())),
                "lit" => ["never", null],
                "class" => ["class", Number(classes, value)],
                "heuristic" => ["heuristic", double.Parse(value, System.Globalization.CultureInfo.InvariantCulture)],
                "star" => ["star", int.TryParse(value, out var cap) ? cap : 1000],
                "ref" => Reference(g, value),
                _ => new JsonArray(type, Children())
            };
            made[0] = Array.IndexOf(Kinds, (string)made[0]!);
            var tags = new JsonArray(((IEnumerable)node.Get("Tags")!).Cast<object>().Select(t => (JsonNode)new JsonArray((string)t.Get("Key")!, (string)t.Get("Value")!, (bool)t.Get("Append")! ? 1 : 0, (bool)t.Get("Action")! ? 1 : 0)).ToArray());
            var cost = (double)node.Get("Cost")!;
            if (tags.Count > 0 || cost != 0) made.Add((JsonNode)tags);
            if (cost != 0) made.Add(cost);
            return made;
        }

        var launch = new JsonObject();
        foreach (var g in grammars.Values.Cast<object>())
        {
            var name = (string)g.Get("Name")!;
            if ((name.EndsWith("/launch") || name.StartsWith("globals/") || name.StartsWith("greetings/")) && Find(g, "TopRule") is { } top) launch[name] = Rule(g, "TopRule", top);
        }
        while (open.TryDequeue(out var next)) rules[next.At] = Node(next.Grammar, next.Node);
        return new JsonObject
        {
            ["launch"] = launch, ["rules"] = rules, ["lists"] = lists,
            ["words"] = string.Join(' ', vocabulary.Keys),
            // Each word's group of sound-alikes (eq_words.txt), by its first word.
            ["groups"] = string.Join(' ', vocabulary.Keys.Select(w => equivalents.Contains(w) ? (string)equivalents[w]! : "-")),
            ["classes"] = new JsonArray(classes.Keys.Select(c => (JsonNode)string.Join(' ', Expand(c).Where(w => Tokens(w) is [var one] && one == w))).ToArray())
        };
    }

    /// <summary>The order of the kinds in nlu/grammar.js.</summary>
    private static readonly string[] Kinds = ["lit", "like", "class", "heuristic", "star", "seq", "alt", "opt", "plus", "kleene", "ref", "w", "name", "list", "never"];

    /// <summary>Every word a bracket expression takes: NativeGrammar.ClassMatches, listing instead of testing.</summary>
    private static HashSet<string> Expand(string body)
    {
        var index = 0;
        HashSet<string> Expression(char stop)
        {
            var atoms = new List<HashSet<string>>(); var alternative = false;
            while (index < body.Length && body[index] != stop)
            {
                var c = body[index++];
                if (char.IsWhiteSpace(c)) continue;
                if (c == '|') { alternative = atoms.Count > 0; continue; }
                var optional = c == '?';
                if (optional && index < body.Length) c = body[index++];
                HashSet<string> atom;
                if (c == '(') { atom = Expression(')'); index++; }
                else atom = [(c == '\\' && index < body.Length ? body[index++] : c).ToString().ToLowerInvariant()];
                if (optional) atom.Add("");
                if (alternative) atoms[^1].UnionWith(atom); else atoms.Add(atom);
                alternative = false;
            }
            var words = new HashSet<string> { "" };
            foreach (var atom in atoms)
            {
                words = words.SelectMany(w => atom.Select(a => w + a)).ToHashSet();
                if (words.Count > 50000) throw new InvalidOperationException("Too many words in [" + body + "]");
            }
            return words;
        }
        return Expression('\0');
    }
}
