// port-nlu <BEefy checkout> <published BEefy> <out dir>: BEefy's language engine as JavaScript (engine.js) plus its data. See ../README.md.
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using PortNlu;

var (source, published, output) = (Path.Combine(args[0], "src"), args[1], args[2]);
var runtime = Path.GetDirectoryName(typeof(object).Assembly.Location)!;
bool Managed(string file) { try { System.Reflection.AssemblyName.GetAssemblyName(file); return true; } catch (BadImageFormatException) { return false; } }
var references = new[] { runtime, runtime.Replace("Microsoft.NETCore.App", "Microsoft.AspNetCore.App"), published }.SelectMany(d => Directory.GetFiles(d, "*.dll"))
    .Where(f => !Path.GetFileName(f).StartsWith("Jibo.") && Managed(f)).DistinctBy(Path.GetFileName).Select(f => MetadataReference.CreateFromFile(f));
var cloud = Path.Combine(source, "Jibo.Cloud/dotnet/src");
var files = new[] { cloud + "/Jibo.Cloud.Application", cloud + "/Jibo.Cloud.Domain", source + "/Jibo.Runtime.Abstractions" }
    .SelectMany(d => Directory.GetFiles(d, "*.cs", SearchOption.AllDirectories)).Where(f => !f.Contains("/obj/") && !f.Contains("/bin/"))
    .Concat([cloud + "/Jibo.Cloud.Infrastructure/Holidays/HolidayCountdownCatalogLoader.cs", cloud + "/Jibo.Cloud.Infrastructure/Conversions/MeasurementConversionCatalogLoader.cs"]);
var options = new CSharpParseOptions(LanguageVersion.Preview);
var trees = files.Order(StringComparer.Ordinal).Select(f => CSharpSyntaxTree.ParseText(File.ReadAllText(f), options, f)).Append(CSharpSyntaxTree.ParseText(
    string.Concat("System|System.Collections.Generic|System.IO|System.Linq|System.Net.Http|System.Threading|System.Threading.Tasks".Split('|').Select(n => $"global using {n};")), options));
var compilation = CSharpCompilation.Create("BEefy", trees, references, new(OutputKind.DynamicallyLinkedLibrary, nullableContextOptions: NullableContextOptions.Enable));
// CS8795: [GeneratedRegex] methods, whose generator doesn't run here (the emitter reads the attribute).
var errors = compilation.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error && d.Id != "CS8795").ToList();
if (errors.Count > 0) { errors.ForEach(Console.Error.WriteLine); return 1; }

var emitter = new Emitter(compilation,
    // Logging, telemetry and the parts that hear audio: calls to them leave nothing behind.
    ["ILogger", "ITurnTelemetrySink", "ITransportMetrics", "IWebSocketTelemetrySink", "Stopwatch", "LoggerExtensions", "BufferedAudioPageClassifier", "OggOpusAudioNormalizer", "AmbientTurnProgressPublisher"],
    Replacements.All);
foreach (var root in Replacements.Roots) emitter.Root(root);
var code = emitter.Run();
var enums = string.Concat(emitter.Enums.Select(e => $"$enums.{e.Key} = {e.Value};\n"));
Directory.CreateDirectory(output);
File.WriteAllText(Path.Combine(output, "engine.js"), Replacements.Header + enums + code + Replacements.Footer);
Data.Write(published, output, emitter.Uses);
if (args.Length > 3) File.WriteAllLines(args[3], emitter.External.Select(e => $"{e.Key}\t{e.Value}")); // what runtime.js has to offer
foreach (var problem in emitter.Problems) Console.WriteLine(problem);
Console.WriteLine($"{code.Length} characters, {emitter.External.Count} .NET members, {emitter.Problems.Count} problems");
return emitter.Problems.Count == 0 ? 0 : 1;
