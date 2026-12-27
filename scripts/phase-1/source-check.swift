// Install once as a user executable. Only these two services and requests are supported.
// No generic password export, key replacement, persistent HTTP cache or redirects.
import Foundation
import Security

func stop(_ code: String, _ status: Int32 = 1) -> Never {
    print(code)
    exit(status)
}

let args = Array(CommandLine.arguments.dropFirst())
#if WIND_CALENDAR
// Separate build and executable. No access to arbitrary Wind tools, hosts or other services.
let name = "wind-calendar"
let methods = ["indicators":"economic_query_indicator_releases", "events":"economic_query_financial_events"]
let regions = ["cn":"中国", "us":"美国"]
let formatter = DateFormatter()
formatter.locale = Locale(identifier: "en_US_POSIX")
formatter.timeZone = TimeZone(identifier: "Asia/Shanghai")
formatter.dateFormat = "yyyy-MM-dd"
formatter.isLenient = false
let storeAction = args.count == 2 && ["add", "check"].contains(args[0]) && args[1] == name
if !storeAction {
    guard args.count == 4, ["calendar", "calendar-pipe"].contains(args[0]),
          methods[args[1]] != nil, regions[args[2]] != nil,
          let day = formatter.date(from: args[3]), formatter.string(from: day) == args[3],
          args[3].count == 10, args[3].hasPrefix("20") else { stop("invalid_calendar_query", 2) }
}
#else
guard args.count == 2, ["add", "check", "probe"].contains(args[0]),
      ["fuyao", "wind"].contains(args[1]) else { stop("usage: source-check add|check|probe fuyao|wind", 2) }
let name = args[1]
#endif
let service = "local.macroeconomic-report." + name
let user = NSUserName()
let path = NSHomeDirectory() + "/Library/Keychains/login.keychain-db"
var login: SecKeychain?
SecKeychainSetUserInteractionAllowed(false)
let opened = SecKeychainOpen(path, &login)
guard opened == errSecSuccess, let chain = login else { stop("keychain_open_error=\(opened)") }

func pipedKey() -> String {
    guard isatty(STDIN_FILENO) == 0 else { stop("pipe_required", 2) }
    let input = FileHandle.standardInput.readDataToEndOfFile()
    let key = String(decoding: input, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    guard (16...512).contains(key.utf8.count), key.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 }),
          name != "fuyao" || key.range(of: "^[a-zA-Z0-9_+./=~-]+$", options: .regularExpression) != nil
    else { stop("invalid_input", 2) }
    return key
}

if args[0] == "add" {
    let key = pipedKey()
    let status = key.withCString {
        SecKeychainAddGenericPassword(chain, UInt32(service.utf8.count), service,
            UInt32(user.utf8.count), user, UInt32(key.utf8.count), $0, nil)
    }
    if status == errSecDuplicateItem { stop("already_present") }
    guard status == errSecSuccess else { stop("keychain_add_error=\(status)") }
    stop("added \(name)", 0)
}

func readKey() -> String {
    var count: UInt32 = 0
    var bytes: UnsafeMutableRawPointer?
    let status = SecKeychainFindGenericPassword(chain, UInt32(service.utf8.count), service,
        UInt32(user.utf8.count), user, &count, &bytes, nil)
    guard status == errSecSuccess, let buffer = bytes else { stop("keychain_read_error=\(status)") }
    defer { SecKeychainItemFreeContent(nil, buffer) }
    return String(decoding: UnsafeRawBufferPointer(start: buffer, count: Int(count)), as: UTF8.self)
}
let key = args[0] == "calendar-pipe" ? pipedKey() : readKey()
guard !key.isEmpty else { stop("empty_key") }
if args[0] == "check" { stop("readable \(name)", 0) }

final class RejectRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

typealias Object = [String: Any]
var request: URLRequest
let id = UUID().uuidString
#if WIND_CALENDAR
guard let tool = methods[args[1]], let country = regions[args[2]] else { stop("invalid_calendar_query", 2) }
let params: Object = ["name": tool, "arguments": [
    "startDate": args[3], "endDate": args[3], "countries": [country]]]
request = URLRequest(url: URL(string: "https://mcp.windalice.com/vserver_edb_data/mcp/")!)
request.httpMethod = "POST"
request.httpBody = try JSONSerialization.data(withJSONObject: [
    "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": params])
request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
request.setValue("application/json", forHTTPHeaderField: "Content-Type")
request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
#else
if name == "fuyao" {
    request = URLRequest(url: URL(string: "https://fuyao.aicubes.cn/api/a-share-index/prices/snapshot?thscodes=000001.SH")!)
    request.setValue(key, forHTTPHeaderField: "X-api-key")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
} else {
    // Only the single-day economic calendar call from the Wind Alice tool catalogue.
    let args = #"{"startDate":"2026-04-10","endDate":"2026-04-10","countries":["美国"]}"#
    let params: Object = ["name": "market_call_tool", "arguments": [
        "toolName": "economic_query_indicator_releases", "arguments": args]]
    request = URLRequest(url: URL(string: "https://mcp.windalice.com/vserver_wind_tools/mcp/")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: [
        "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": params])
    request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
}
#endif
request.setValue("macroeconomic-report/0.1", forHTTPHeaderField: "User-Agent")
let config = URLSessionConfiguration.ephemeral
config.urlCache = nil
config.httpCookieStorage = nil
config.urlCredentialStorage = nil
config.timeoutIntervalForResource = 20
let session = URLSession(configuration: config, delegate: RejectRedirect(), delegateQueue: nil)
let start = DispatchTime.now()
do {
    let (data, response) = try await session.data(for: request)
    let ms = (DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000
    let http = (response as? HTTPURLResponse)?.statusCode ?? 0
    let prefix = "\(name) http=\(http) ms=\(ms)"
    guard http == 200 else { stop(prefix) }
    #if !WIND_CALENDAR
    if name == "fuyao" {
        let obj = try JSONSerialization.jsonObject(with: data) as? Object
        let code = obj?["code"] as? Int ?? -1
        guard code == 0, let result = obj?["data"] as? Object, let rows = result["item"] as? [Object],
              rows.count == 1, rows[0]["thscode"] as? String == "000001.SH",
              rows[0]["last_price"] is NSNumber, let ts = result["timestamp"] as? Int,
              (1_000_000_000_000..<10_000_000_000_000).contains(ts) else { stop(prefix + " unavailable code=\(code)") }
        stop(prefix + " matched code=0 count=1", 0)
    }
    #endif
    let body = String(decoding: data, as: UTF8.self)
    let lines = body.split(whereSeparator: \.isNewline).filter { $0.hasPrefix("data:") }
    let candidates = lines.isEmpty ? [data] : lines.map { Data($0.dropFirst(5).utf8) }
    for raw in candidates {
        guard let obj = try? JSONSerialization.jsonObject(with: raw) as? Object, obj["id"] as? String == id,
              let result = obj["result"] as? Object else { continue }
        let parts = result["content"] as? [Object]
        let text = parts?.compactMap { $0["text"] as? String }.joined() ?? ""
        let structured = result["structuredContent"] as? Object
        if result["isError"] as? Bool == true {
            let status = structured?["code"] as? Int ?? Int(structured?["code"] as? String ?? "") ?? -1
            let unavailable = text.contains("未注册") || text.contains("不可用")
            stop(prefix + " tool_error=\(status) unavailable=\(unavailable)")
        }
        #if WIND_CALENDAR
        guard let groups = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [Object],
              !text.contains(key) else { stop(prefix + " unverified_schema") }
        let listKey = args[1] == "indicators" ? "ecoIndexBeanList" : "events"
        let keep = Set(["country", "dataDate", "edbIndexCode", "forecast", "frequency", "importanceLevels",
                        "indicatorName", "present", "previous", "publishDate", "publishDateTime",
                        "source", "unit", "eventId", "eventName"])
        var safe: [Object] = []
        for group in groups {
            guard let region = group["country"] as? String, let list = group[listKey] as? [Object] else {
                stop(prefix + " unverified_schema")
            }
            safe.append(["country": region, listKey: list.map { $0.filter { keep.contains($0.key) } }])
        }
        let output = try JSONSerialization.data(withJSONObject: safe)
        stop(String(decoding: output, as: UTF8.self), 0)
        #else
        let table = (try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? Object) ?? structured
        guard let rows = table?["rows"] as? [Any], let columns = table?["columnNames"] as? [String] else {
            stop(prefix + " unverified_schema")
        }
        let relevant = ["预期","预测","前值","修订","调查","时间","公布值"].filter { label in
            columns.contains(where: { $0.contains(label) })
        }
        stop(prefix + " rows=\(rows.count) fields=" + relevant.joined(separator: ","), rows.isEmpty ? 1 : 0)
        #endif
    }
    stop(prefix + " unverified_rpc")
} catch {
    stop("request_or_parse_failed")
}
