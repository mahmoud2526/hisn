// Website filter (Kotlin: android/.../filter/). A local VPN that sees DNS names only:
// blocks adult sites, forces safe search (Google, YouTube, Bing, DuckDuckGo), and sends every
// other name to Cloudflare for Families (1.1.1.3), which also blocks adult sites.
import 'package:flutter/services.dart';

class WebFilter {
  static const _ch = MethodChannel('hisn/filter');

  /// {running: bool, blocked: int}
  static Future<Map<String, dynamic>> status() async {
    try {
      return Map<String, dynamic>.from(await _ch.invokeMethod<Map>('status') ?? const {});
    } catch (_) {
      return {'running': false, 'blocked': 0};
    }
  }

  /// Asks Android's VPN permission the first time. Returns true when the filter is on.
  static Future<bool> start() async => await _ch.invokeMethod<bool>('start') ?? false;

  static Future<void> stop() => _ch.invokeMethod('stop');

  /// Android's VPN screen, to turn on "Always-on VPN" + "Block connections without VPN".
  static Future<void> openVpnSettings() => _ch.invokeMethod('openVpnSettings');
}
