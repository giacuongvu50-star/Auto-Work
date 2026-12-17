using System;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// Windows Native Messaging 宿主：仅受限分帧转发，无业务数据落盘、无命令执行。
public static class Program {
    private const int MaxFrameBytes = 128 * 1024;
    private class Manifest { public string[] allowed_origins { get; set; } }

    private static byte[] ReadExactly(Stream stream, int count, bool allowEof) {
        var bytes = new byte[count];
        int offset = 0;
        while (offset < count) {
            int read = stream.Read(bytes, offset, count - offset);
            if (read == 0) {
                if (allowEof && offset == 0) return null;
                throw new EndOfStreamException();
            }
            offset += read;
        }
        return bytes;
    }
    private static void Forward(Stream source, Stream target) {
        while (true) {
            var header = ReadExactly(source, 4, true);
            if (header == null) return;
            uint length = BitConverter.ToUInt32(header, 0);
            if (length == 0 || length > MaxFrameBytes) throw new InvalidDataException();
            var body = ReadExactly(source, (int)length, false);
            target.Write(header, 0, 4);
            target.Write(body, 0, body.Length);
            target.Flush();
        }
    }
    public static int Main(string[] args) {
        try {
            string origin = args.Length > 0 ? args[0] : "";
            var json = new JavaScriptSerializer();
            var configPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "com.gravity.collector.json");
            var config = json.Deserialize<Manifest>(File.ReadAllText(configPath));
            if (config.allowed_origins == null || !config.allowed_origins.Contains(origin)) return 2;
            var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile).ToLowerInvariant();
            string suffix;
            using (var sha = SHA256.Create()) suffix = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(home))).Replace("-", "").ToLowerInvariant().Substring(0, 16);
            using (var pipe = new NamedPipeClientStream(".", "gravity-collector-" + suffix, PipeDirection.InOut, PipeOptions.Asynchronous)) {
                pipe.Connect(5000);
                var hello = Encoding.UTF8.GetBytes(json.Serialize(new { type = "HOST", origin = origin }));
                var header = BitConverter.GetBytes(hello.Length);
                pipe.Write(header, 0, 4);
                pipe.Write(hello, 0, hello.Length);
                pipe.Flush();
                var input = Console.OpenStandardInput();
                var output = Console.OpenStandardOutput();
                var workers = new[] { Task.Run(() => Forward(input, pipe)), Task.Run(() => Forward(pipe, output)) };
                workers[Task.WaitAny(workers)].GetAwaiter().GetResult();
            }
            return 0;
        } catch {
            Console.Error.WriteLine("Gravity 通信宿主无法连接，请检查注册配置及桌面软件状态。");
            return 1;
        }
    }
}
