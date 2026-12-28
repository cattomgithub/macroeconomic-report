// Restricted Mac mini helper. Never accepts a host, symbol, token or arbitrary API path.
// Only an explicit "confirm" can request interaction in the signed-in user's Aqua session.
import Foundation
import Security
import CoreFoundation

typealias Object = [String: Any]
let args = Array(CommandLine.arguments.dropFirst())
let codes = ["000001.SH", "000300.SH"]
var calls = 0
func finish(_ outcome: String, _ result: Object = [:]) -> Never {
    let packet = result.merging(["outcome": outcome, "calls": calls]) { _, new in new }
    guard let data = try? JSONSerialization.data(withJSONObject: packet) else { exit(1) }
    print(String(decoding: data, as: UTF8.self))
    exit(0)
}

let formatter = DateFormatter()
formatter.locale = Locale(identifier: "en_US_POSIX")
formatter.timeZone = TimeZone(identifier: "Asia/Shanghai")
formatter.dateFormat = "yyyy-MM-dd"
formatter.isLenient = false
guard args.count == 3, ["confirm", "query"].contains(args[0]),
      let from = formatter.date(from: args[1]), let to = formatter.date(from: args[2]),
      args[1].hasPrefix("20"), args[1].count == 10, args[2].count == 10,
      formatter.string(from: from) == args[1], formatter.string(from: to) == args[2],
      args[1].prefix(7) == args[2].prefix(7), from <= to, to.timeIntervalSince(from) < 7 * 86400,
      args[2] < formatter.string(from: Date()) else { finish("invalid") }

func credential() -> String {
    let service = "local.macroeconomic-report.fuyao"
    let user = NSUserName()
    if args[0] != "confirm" { SecKeychainSetUserInteractionAllowed(false) }
    var login: SecKeychain?
    guard SecKeychainOpen(NSHomeDirectory() + "/Library/Keychains/login.keychain-db", &login) == errSecSuccess,
          let chain = login else { finish("unavailable") }
    var size: UInt32 = 0
    var data: UnsafeMutableRawPointer?
    let status = SecKeychainFindGenericPassword(chain, UInt32(service.utf8.count), service,
        UInt32(user.utf8.count), user, &size, &data, nil)
    guard status == errSecSuccess, let bytes = data else { finish("auth") }
    defer { SecKeychainItemFreeContent(nil, bytes) }
    let key = String(decoding: UnsafeRawBufferPointer(start: bytes, count: Int(size)), as: UTF8.self)
    guard (16...512).contains(size), key.range(of: "^[a-zA-Z0-9_+./=~-]+$", options: .regularExpression) != nil
      else { finish("auth") }
    return key
}

final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

let key = credential()
let config = URLSessionConfiguration.ephemeral
config.urlCache = nil
config.httpCookieStorage = nil
config.urlCredentialStorage = nil
config.timeoutIntervalForResource = 20
let session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
func number(_ raw: Any?) -> NSNumber? {
    guard let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
    return n
}
func get(_ path: String) async throws -> Object {
    var req = URLRequest(url: URL(string: "https://fuyao.aicubes.cn/api/" + path)!)
    req.setValue(key, forHTTPHeaderField: "X-api-key")
    req.setValue("application/json", forHTTPHeaderField: "Accept")
    calls += 1
    let (body, resp) = try await session.data(for: req)
    let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
    let obj = try? JSONSerialization.jsonObject(with: body) as? Object
    let code = number(obj?["code"])
    if status == 429 || code == 4001 {
        finish((obj?["message"] as? String)?.contains("daily_limited") == true ? "daily_limited" : "rate_limited")
    }
    if status == 401 || code == 2001 { finish("auth") }
    if status == 403 || code == 2003 { finish("permission") }
    guard status == 200, code == 0 else { finish("failed") }
    guard let data = obj?["data"] as? Object else { finish("invalid") }
    return data
}
let start = Int64(from.timeIntervalSince1970) * 1000
let end = Int64(to.timeIntervalSince1970) * 1000 + 86399999
let range = args[1...2].map { $0.replacingOccurrences(of: "-", with: "") }
do {
    let calendar = try await get("a-share/calendar/trading-days?start_date=\(range[0])&end_date=\(range[1])")
    guard let rows = calendar["item"] as? [Object], rows.count <= 7 else { finish("invalid") }
    var days: [Int64] = []
    for row in rows {
        guard let stamp = number(row["date_ms"]), stamp.doubleValue == Double(stamp.int64Value),
              (start...end).contains(stamp.int64Value), (stamp.int64Value - start) % 86400000 == 0,
              stamp.int64Value > (days.last ?? 0), let date = row["date"] as? String,
              date == formatter.string(from: Date(timeIntervalSince1970: stamp.doubleValue / 1000))
                  .replacingOccurrences(of: "-", with: "") else { finish("invalid") }
        days.append(stamp.int64Value)
    }
    if days.isEmpty { finish("empty", ["days": days]) }
    try await Task.sleep(nanoseconds: 2_100_000_000)
    let symbols = codes.joined(separator: ",")
    let batch = try await get("a-share-index/prices/historical-batch?thscodes=\(symbols)&interval=1d&start=\(start)&end=\(end)")
    guard batch["interval"] as? String == "1d", batch["adjust"] is NSNull,
          let items = batch["item"] as? [Object], items.count <= codes.count else { finish("invalid") }
    var groups: [Object] = []
    for item in items {
        guard let code = item["thscode"] as? String, codes.contains(code),
              let bars = item["item"] as? [Object], bars.count <= days.count else { finish("invalid") }
        var prices: [Object] = []
        for bar in bars {
            guard let stamp = number(bar["date_ms"]), let close = number(bar["close_price"]),
                  let high = number(bar["high_price"]), let low = number(bar["low_price"]),
                  low.doubleValue > 0, low.doubleValue <= close.doubleValue, close.doubleValue <= high.doubleValue
              else { finish("invalid") }
            prices.append(["date_ms": stamp, "close_price": close])
        }
        groups.append(["thscode": code, "item": prices])
    }
    finish("ok", ["days": days, "groups": groups])
} catch let error as URLError where error.code == .timedOut {
    finish("timeout")
} catch {
    finish("failed")
}
