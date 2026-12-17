#import <Foundation/Foundation.h>
#include <mach-o/dyld.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <pthread.h>
#include <signal.h>
#include <unistd.h>
#include <errno.h>
#include <limits.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// macOS 原生宿主：Foundation 解析注册配置，POSIX socket 转发受限消息。
// 无 Node/Python/.NET 运行时依赖，无业务数据落盘。
static const uint32_t MaxManifestBytes = 16 * 1024;
static const uint32_t MaxFrameBytes = 128 * 1024;
static NSString *const HostName = @"com.gravity.collector";
static int fail(NSString *message) {
    fprintf(stderr, "%s\n", message.UTF8String);
    return 1;
}
static BOOL validID(NSString *value) {
    return [value isKindOfClass:NSString.class] && value.length == 32 &&
        [value rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"abcdefghijklmnop"] invertedSet]].location == NSNotFound;
}
static BOOL validOrigin(NSString *value) {
    NSString *prefix = @"chrome-extension://";
    return [value isKindOfClass:NSString.class] && value.length == prefix.length + 33 && [value hasPrefix:prefix] && [value hasSuffix:@"/"] &&
        validID([value substringWithRange:NSMakeRange(prefix.length, value.length - prefix.length - 1)]);
}
static NSString *executablePath(void) {
    uint32_t size = PATH_MAX;
    char buffer[PATH_MAX], resolved[PATH_MAX];
    if (_NSGetExecutablePath(buffer, &size) != 0 || !realpath(buffer, resolved)) return nil;
    return [[NSFileManager defaultManager] stringWithFileSystemRepresentation:resolved length:strlen(resolved)];
}
static NSDictionary *readManifest(NSString *path) {
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (!data || data.length > MaxManifestBytes) return nil;
    id value = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}
static BOOL isSymlink(NSString *path) {
    return [[[NSFileManager defaultManager] attributesOfItemAtPath:path error:NULL][NSFileType] isEqual:NSFileTypeSymbolicLink];
}
static NSArray<NSString *> *browserManifests(void) {
    NSString *library = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support"];
    return @[[library stringByAppendingPathComponent:@"Google/Chrome/NativeMessagingHosts/com.gravity.collector.json"],
             [library stringByAppendingPathComponent:@"Microsoft Edge/NativeMessagingHosts/com.gravity.collector.json"]];
}
static int registerHost(NSArray<NSString *> *args, NSString *selfPath) {
    NSMutableDictionary<NSNumber *, NSString *> *requested = [NSMutableDictionary dictionary];
    for (NSUInteger i = 2; i < args.count; i += 2) {
        if (i + 1 >= args.count || !validID(args[i + 1])) return fail(@"扩展 ID 须为 32 位 a-p 字母。");
        NSNumber *browser = [args[i] isEqual:@"--chrome-extension-id"] ? @0 : [args[i] isEqual:@"--edge-extension-id"] ? @1 : nil;
        if (!browser || requested[browser]) return fail(@"注册参数不合法或重复。");
        requested[browser] = [NSString stringWithFormat:@"chrome-extension://%@/", args[i + 1]];
    }
    if (!requested.count) return fail(@"请提供 --chrome-extension-id 或 --edge-extension-id。");
    NSArray<NSString *> *paths = browserManifests();
    NSFileManager *fm = NSFileManager.defaultManager;
    NSMutableSet<NSString *> *allowed = [NSMutableSet set];
    // 先检查所有目标；拒绝覆盖别处安装的同名宿主或符号链接。
    for (NSUInteger i = 0; i < paths.count; i++) {
        NSDictionary *old = readManifest(paths[i]);
        BOOL exists = [fm fileExistsAtPath:paths[i]] || isSymlink(paths[i]);
        if (requested[@(i)] && exists && (isSymlink(paths[i]) || ![old[@"path"] isEqual:selfPath])) return fail(@"已有其他位置的宿主注册，请先从原目录卸载。");
        if (requested[@(i)]) [allowed addObject:requested[@(i)]];
        else if ([old[@"path"] isEqual:selfPath] && [old[@"allowed_origins"] isKindOfClass:NSArray.class]) {
            for (NSString *origin in old[@"allowed_origins"]) if (validOrigin(origin)) [allowed addObject:origin];
        }
    }
    NSDictionary *manifest = @{@"name": HostName, @"description": @"Gravity 数据采集通信宿主", @"path": selfPath, @"type": @"stdio", @"allowed_origins": [allowed.allObjects sortedArrayUsingSelector:@selector(compare:)]};
    NSData *data = [NSJSONSerialization dataWithJSONObject:manifest options:NSJSONWritingPrettyPrinted error:NULL];
    NSString *hostConfig = [[selfPath stringByDeletingLastPathComponent] stringByAppendingPathComponent:@"com.gravity.collector.json"];
    if (isSymlink(hostConfig)) return fail(@"宿主配置不能为符号链接。");
    NSMutableArray<NSString *> *destinations = [NSMutableArray arrayWithObject:hostConfig];
    for (NSNumber *index in requested) [destinations addObject:paths[index.unsignedIntegerValue]];
    for (NSString *destination in destinations) {
        NSData *destinationData = data;
        if (![destination isEqual:hostConfig]) {
            NSMutableDictionary *browserManifest = [manifest mutableCopy];
            browserManifest[@"allowed_origins"] = @[requested[@([paths indexOfObject:destination])]];
            destinationData = [NSJSONSerialization dataWithJSONObject:browserManifest options:NSJSONWritingPrettyPrinted error:NULL];
        }
        if (![fm createDirectoryAtPath:destination.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions: @0700} error:NULL] ||
            ![destinationData writeToFile:destination options:NSDataWritingAtomic error:NULL] ||
            ![fm setAttributes:@{NSFilePosixPermissions: @0600} ofItemAtPath:destination error:NULL]) return fail(@"宿主注册写入失败，请检查当前用户目录权限后重试。");
    }
    fprintf(stderr, "已注册当前用户的 macOS 宿主。请启动 Gravity 并在插件中配对。\n");
    return 0;
}
static int unregisterHost(NSString *selfPath) {
    NSMutableArray<NSString *> *paths = [browserManifests() mutableCopy];
    [paths addObject:[[selfPath stringByDeletingLastPathComponent] stringByAppendingPathComponent:@"com.gravity.collector.json"]];
    for (NSString *path in paths) {
        if (!isSymlink(path) && [readManifest(path)[@"path"] isEqual:selfPath] && ![NSFileManager.defaultManager removeItemAtPath:path error:NULL]) return fail(@"移除宿主注册失败，请检查文件权限。");
    }
    fprintf(stderr, "已移除指向本目录的宿主注册，未删除 Gravity 数据库。\n");
    return 0;
}

// 0=正常 EOF，1=成功，-1=截断/读取失败。按字节转发，中文长度不会失真。
static int readExact(int fd, void *buffer, size_t size) {
    size_t offset = 0;
    while (offset < size) {
        ssize_t n = read(fd, (char *)buffer + offset, size - offset);
        if (n < 0 && errno == EINTR) continue;
        if (n == 0) return offset == 0 ? 0 : -1;
        if (n < 0) return -1;
        offset += (size_t)n;
    }
    return 1;
}
static BOOL writeExact(int fd, const void *buffer, size_t size) {
    size_t offset = 0;
    while (offset < size) {
        ssize_t n = write(fd, (const char *)buffer + offset, size - offset);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return NO;
        offset += (size_t)n;
    }
    return YES;
}
static int forward(int source, int target) {
    uint8_t body[128 * 1024];
    while (YES) {
        uint32_t size = 0;
        int result = readExact(source, &size, sizeof(size));
        if (result == 0) return 0;
        if (result < 0 || size == 0 || size > MaxFrameBytes || readExact(source, body, size) != 1) return 1;
        if (!writeExact(target, &size, sizeof(size)) || !writeExact(target, body, size)) return 1;
    }
}
static void *forwardInput(void *raw) {
    int fd = *(int *)raw;
    int result = forward(STDIN_FILENO, fd);
    shutdown(fd, SHUT_RDWR);
    _exit(result);
    return NULL;
}
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSString *selfPath = executablePath();
        if (!selfPath) return fail(@"无法定位宿主可执行文件。");
        NSArray<NSString *> *args = NSProcessInfo.processInfo.arguments;
        if (argc >= 2 && [args[1] isEqual:@"--register"]) return registerHost(args, selfPath);
        if (argc == 2 && [args[1] isEqual:@"--unregister"]) return unregisterHost(selfPath);
        NSString *origin = argc >= 2 ? args[1] : @"";
        NSString *config = [[selfPath stringByDeletingLastPathComponent] stringByAppendingPathComponent:@"com.gravity.collector.json"];
        id allowed = readManifest(config)[@"allowed_origins"];
        if (!validOrigin(origin) || ![allowed isKindOfClass:NSArray.class] || ![allowed containsObject:origin]) return fail(@"扩展来源未获授权，请检查宿主注册。");
        uid_t uid = geteuid();
#ifdef GRAVITY_TEST_SOCKET_DIRECTORY
        // 仅测试构建启用，生产宿主仍使用固定的当前用户端点。
        NSString *directory = @GRAVITY_TEST_SOCKET_DIRECTORY;
#else
        NSString *directory = [NSString stringWithFormat:@"/tmp/gravity-collector-%u", uid];
#endif
        NSString *path = [directory stringByAppendingPathComponent:@"bridge.sock"];
        struct stat info;
        if (lstat(directory.fileSystemRepresentation, &info) != 0 || !S_ISDIR(info.st_mode) || info.st_uid != uid || (info.st_mode & 077) != 0) return fail(@"Gravity 未启动或通信目录权限不正确。");
        if (lstat(path.fileSystemRepresentation, &info) != 0 || !S_ISSOCK(info.st_mode) || info.st_uid != uid) return fail(@"Gravity 通信端点不存在或不属于当前用户。");
        int fd = socket(AF_UNIX, SOCK_STREAM, 0);
        if (fd < 0) return fail(@"无法创建本机通信连接。");
        struct sockaddr_un address = {0};
        address.sun_family = AF_UNIX;
        address.sun_len = sizeof(address);
        if (strlcpy(address.sun_path, path.fileSystemRepresentation, sizeof(address.sun_path)) >= sizeof(address.sun_path) || connect(fd, (struct sockaddr *)&address, sizeof(address)) != 0) { close(fd); return fail(@"无法连接 Gravity，请先启动桌面软件。"); }
        uid_t peerUid; gid_t peerGid;
        if (getpeereid(fd, &peerUid, &peerGid) != 0 || peerUid != uid) { close(fd); return fail(@"Gravity 服务不属于当前用户。"); }
        signal(SIGPIPE, SIG_IGN);
        NSData *hello = [NSJSONSerialization dataWithJSONObject:@{@"type": @"HOST", @"origin": origin} options:0 error:NULL];
        uint32_t size = (uint32_t)hello.length;
        if (!writeExact(fd, &size, sizeof(size)) || !writeExact(fd, hello.bytes, hello.length)) { close(fd); return 1; }
        pthread_t thread;
        if (pthread_create(&thread, NULL, forwardInput, &fd) != 0) { close(fd); return 1; }
        pthread_detach(thread);
        int result = forward(fd, STDOUT_FILENO);
        shutdown(fd, SHUT_RDWR);
        close(fd);
        return result;
    }
}
