using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using System.Diagnostics;
using System.Runtime.Loader;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
var input = JsonNode.Parse(Console.In.ReadToEnd())!;
var sources = input["sources"]!.AsObject().ToDictionary(x => x.Key, x => (string)x.Value!);
var file = (string)input["file"]!;
var sites = input["sites"]!.AsArray();
var results = new List<object>();
var diagnostics = new List<object>();
var edits = new List<object>();
var rename = input["rename"];
var options=input["options"]!;
var receivedDiagnostics=false;
void Edit(string key, int line, int start, int end){
    if(!sources.TryGetValue(key,out var src) || rename==null) return;
    var lines=src.Split('\n');
    if(line<0||line>=lines.Length||start<0||end>lines[line].Length||end<=start||
        lines[line][start..end]!=(string)rename["name"]!) return;
    edits.Add(new {file=key,line=line+1,start,end,preview=lines[line].Trim()});
}
try {
    if (input["clang"] is JsonNode executable)
        await Clang(executable.GetValue<string>());
    else {
        // Resolve the installed SDK's compiler without shipping a private copy.
        var sdk = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath!)!, "sdk");
        var compiler = Directory.GetDirectories(sdk)
            .Where(d => Path.GetFileName(d).StartsWith(Environment.Version.Major + "."))
            .OrderByDescending(d => Version.TryParse(Path.GetFileName(d), out var v) ? v : new Version())
            .Select(d => Path.Combine(d,"Roslyn","bincore")).FirstOrDefault(Directory.Exists)
            ?? throw new InvalidOperationException("Install the .NET SDK matching runtime " + Environment.Version.Major);
        AssemblyLoadContext.Default.Resolving += (ctx, name) => {
            var path = Path.Combine(compiler, name.Name + ".dll");
            return File.Exists(path) ? ctx.LoadFromAssemblyPath(path) : null;
        };
        Roslyn();
    }
    Console.Write(JsonSerializer.Serialize(new {matches=results,diagnostics,edits,origin=options["origin"],
        flagCount=options["flags"]?.AsArray().Count??0, receivedDiagnostics}));
} catch(Exception e) { Console.Error.Write(e.Message); Environment.ExitCode=1; }

void Roslyn() {
    var trees = sources.Select(kv=>CSharpSyntaxTree.ParseText(kv.Value,path:kv.Key)).ToList();
    var target = trees.Single(t=>t.FilePath==file);
    trees.Add(CSharpSyntaxTree.ParseText("global using System; global using System.Collections.Generic; global using System.Threading.Tasks; global using System.Linq;"));
    var refs = ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!).Split(Path.PathSeparator)
        .Select(p=>MetadataReference.CreateFromFile(p));
    var compilation = CSharpCompilation.Create("Inspection", trees, refs);
    var model = compilation.GetSemanticModel(target);
    receivedDiagnostics=true;
    foreach(var d in model.GetDiagnostics().Where(d=>d.Severity>=DiagnosticSeverity.Warning).Take(120)){
        var at=d.Location.GetLineSpan().StartLinePosition;
        diagnostics.Add(new {file,line=at.Line+1,column=at.Character,severity=d.Severity==DiagnosticSeverity.Error?"error":"warning",message=d.Id+" "+d.GetMessage()});
    }
    if(rename!=null){
        var text=target.GetText();
        var pos=text.Lines[(int)rename["line"]!-1].Start+(int)rename["utf16"]!;
        var token=target.GetRoot().FindToken(pos);
        ISymbol? Symbol(SemanticModel sm,SyntaxToken t){
            if(t.Parent is not SyntaxNode node)return null;
            var sym=sm.GetDeclaredSymbol(node)??sm.GetSymbolInfo(node).Symbol;
            if(sym is IMethodSymbol {MethodKind:MethodKind.Constructor} ctor)return ctor.ContainingType;
            return sym?.OriginalDefinition;
        }
        var original=Symbol(model,token);
        if(original==null||!original.Locations.Any(l=>l.IsInSource))throw new InvalidOperationException("No unambiguous declaration in this solution.");
        if(!SyntaxFacts.IsValidIdentifier((string)rename["newName"]!))throw new InvalidOperationException("Invalid C# identifier");
        if(model.LookupSymbols(pos,name:(string)rename["newName"]!).Any())throw new InvalidOperationException("Name already in scope.");
        foreach(var tree in trees.Where(t=>sources.ContainsKey(t.FilePath))){
            var sm=compilation.GetSemanticModel(tree);
            foreach(var t in tree.GetRoot().DescendantTokens().Where(t=>t.IsKind(SyntaxKind.IdentifierToken)&&t.Text==token.Text)){
                if(!SymbolEqualityComparer.Default.Equals(Symbol(sm,t),original))continue;
                var at=t.GetLocation().GetLineSpan().StartLinePosition;
                Edit(tree.FilePath,at.Line,at.Character,at.Character+t.Text.Length);
            }
        }
    }
    foreach(var site in sites) {
        int row=(int)site!["line"]!-1, column=(int)site["utf16"]!;
        if(row<0||row>=target.GetText().Lines.Count) continue;
        var line=target.GetText().Lines[row];
        if(column>=line.Span.Length)continue;
        var expr=target.GetRoot().FindToken(line.Start+column).Parent?.AncestorsAndSelf().OfType<InvocationExpressionSyntax>().FirstOrDefault();
        if(expr==null||model.GetSymbolInfo(expr).Symbol is not IMethodSymbol method)continue;
        var loc=(method.ReducedFrom??method).OriginalDefinition.Locations.FirstOrDefault(l=>l.IsInSource);
        if(loc==null)continue;
        var span=loc.GetLineSpan();
        results.Add(new {site, file=span.Path,line=span.StartLinePosition.Line+1,name=method.Name});
    }
}
async Task Clang(string exe) {
    // Analyze a disposable source tree with an allowlisted compilation database.
    var root=Path.GetFullPath(".")+Path.DirectorySeparatorChar;
    var paths=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    foreach(var (key,text) in sources) {
        var path=Path.GetFullPath(key);
        if(!path.StartsWith(root,StringComparison.OrdinalIgnoreCase)||key.Contains(':'))continue;
        paths[path]=key;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllTextAsync(path,text);
    }
    var uri=new Uri(Path.GetFullPath(file)).AbsoluteUri;
    var args=new List<string>{"clang++","-fsyntax-only","-fms-extensions","-I",root};
    var projectRoot=Path.GetFullPath((string)options["root"]!)+Path.DirectorySeparatorChar;
    var flags=options["flags"]!.AsArray().Select(v=>(string)v!).ToArray();
    for(int i=0;i<flags.Length;i++){
        if(flags[i]=="-I"&&i+1<flags.Length&&flags[i+1].StartsWith(projectRoot,StringComparison.OrdinalIgnoreCase)){
            var local=Path.Combine(root,flags[i+1][projectRoot.Length..]);
            if(Directory.Exists(local)){args.Add("-I");args.Add(local);}
        }
        args.Add(flags[i]);
    }
    args.Add(Path.GetFullPath(file));
    var db=new[]{new {directory=root,file=Path.GetFullPath(file),arguments=args}};
    await File.WriteAllTextAsync("compile_commands.json",JsonSerializer.Serialize(db));
    using var proc=Process.Start(new ProcessStartInfo(exe,"--background-index=false --enable-config=false --clang-tidy=false --log=error -j=2"){
        RedirectStandardOutput=true, RedirectStandardInput=true, RedirectStandardError=true, UseShellExecute=false, CreateNoWindow=true
    })!;
    proc.BeginErrorReadLine();
    using var limit=new CancellationTokenSource(TimeSpan.FromSeconds(40));
    var token=limit.Token;
    var output=proc.StandardOutput.BaseStream;
    async Task Send(object request) {
        var data=JsonSerializer.SerializeToUtf8Bytes(request);
        var stream=proc.StandardInput.BaseStream;
        await stream.WriteAsync(Encoding.ASCII.GetBytes($"Content-Length: {data.Length}\r\n\r\n"),token);
        await stream.WriteAsync(data,token);
        await stream.FlushAsync(token);
    }
    async Task<JsonNode?> Reply(int id) {
        while(true){
            var header=new StringBuilder();
            var one=new byte[1];
            do {
                await output.ReadExactlyAsync(one,token);
                header.Append((char)one[0]);
                if(header.Length>4096)throw new InvalidDataException();
            } while(!header.ToString().EndsWith("\r\n\r\n"));
            var length=int.Parse(header.ToString().Split("\r\n").First(s=>s.StartsWith("Content-Length:")).Split(':')[1]);
            if(length>16000000)throw new InvalidDataException();
            var data=new byte[length];
            await output.ReadExactlyAsync(data,token);
            var reply=JsonNode.Parse(data)!;
            if((string?)reply["method"]=="textDocument/publishDiagnostics"&&reply["params"] is JsonNode info
                &&new Uri((string)info["uri"]!).LocalPath.Equals(Path.GetFullPath(file),StringComparison.OrdinalIgnoreCase)){
                receivedDiagnostics=true;
                diagnostics.Clear();
                foreach(var d in info["diagnostics"]!.AsArray().Take(120)){
                    var pos=d!["range"]!["start"]!;
                    diagnostics.Add(new {file,line=(int)pos["line"]!+1,column=(int)pos["character"]!,
                        severity=(int?)d["severity"]==1?"error":"warning",message=(string)d["message"]!});
                }
            }
            if(reply["id"]?.ToString()==id.ToString()){
                if(reply["error"]!=null && rename!=null)throw new InvalidOperationException(reply["error"]!["message"]!.ToString());
                return reply["result"];
            }
        }
    }
    try {
        await Send(new {jsonrpc="2.0",id=1,method="initialize",@params=new {processId=Environment.ProcessId,rootUri=new Uri(root).AbsoluteUri,capabilities=new {}}});
        await Reply(1);
        await Send(new {jsonrpc="2.0",method="initialized",@params=new {}});
        await Send(new {jsonrpc="2.0",method="textDocument/didOpen",@params=new {textDocument=new {uri,languageId="cpp",version=1,text=sources[file]}}});
        int id=1;
        await Send(new {jsonrpc="2.0",id=++id,method="textDocument/documentSymbol",@params=new {textDocument=new {uri}}});
        await Reply(id);
        if(rename!=null){
            var position=new {line=(int)rename["line"]!-1, character=(int)rename["utf16"]!};
            await Send(new {jsonrpc="2.0",id=++id,method="textDocument/rename",@params=new {textDocument=new {uri},position,newName=(string)rename["newName"]!}});
            var workspace=await Reply(id);
            if(workspace?["changes"] is JsonObject changes){
                foreach(var pair in changes){
                    if(!paths.TryGetValue(new Uri(pair.Key).LocalPath,out var key))continue;
                    foreach(var edit in pair.Value!.AsArray()){
                        var r=edit!["range"]!;
                        if((int)r["start"]!["line"]! != (int)r["end"]!["line"]!)continue;
                        Edit(key,(int)r["start"]!["line"]!,(int)r["start"]!["character"]!,(int)r["end"]!["character"]!);
                    }
                }
            }
        }
        foreach(var site in sites){
            var position=new {line=(int)site!["line"]!-1,character=(int)site["utf16"]!};
            await Send(new {jsonrpc="2.0",id=++id,method="textDocument/definition",@params=new {textDocument=new {uri},position}});
            if(await Reply(id) is not JsonArray {Count:1} locations)continue;
            var loc=locations[0]!;
            if(paths.TryGetValue(new Uri((string)loc["uri"]!).LocalPath,out var key))
                results.Add(new {site,file=key,line=(int)loc["range"]!["start"]!["line"]!+1,name=(string)site["name"]!});
        }
        if(!receivedDiagnostics){
            limit.CancelAfter(TimeSpan.FromSeconds(2));
            try {await Reply(-1);} catch(OperationCanceledException) {}
        }
    } finally { if(!proc.HasExited)proc.Kill(true); }
}
