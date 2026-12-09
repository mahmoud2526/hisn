// HTTP client for the Hisn server (server/ — Cloudflare Worker + D1).
// Every /v1 call except /v1/blocklist carries the Firebase ID token (AuthService.idToken()).
// pubspec: http: ^1.2.0
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

class HisnApiException implements Exception {
  final int status;
  final String code;
  final Map<String, dynamic> body;
  HisnApiException(this.status, this.code, [this.body = const {}]);
  bool get isDailyLimit => status == 429;
  bool get needsSignIn => status == 401;
  @override
  String toString() => 'HisnApiException($status, $code)';
}

class HisnApi {
  HisnApi({required this.baseUrl, required this.deviceId, required this.idToken, this.appCheckToken, http.Client? client})
      : _client = client ?? http.Client();

  /// e.g. https://hisn-ai.<your-subdomain>.workers.dev
  final String baseUrl;

  /// Random id created once on first launch and saved (shared_preferences). Used only for
  /// rate limits and for counting distinct devices behind reports (anti-abuse).
  final String deviceId;

  /// Returns the current Firebase ID token (refreshed by Firebase), or null when signed out.
  final Future<String?> Function() idToken;

  /// Firebase App Check token (Update 22), e.g. () => FirebaseAppCheck.instance.getToken().
  /// Play edition: Play Integrity provider. GitHub edition: its own provider/app id (Update 21).
  /// Null -> header not sent (fine while the server runs APP_CHECK=off or monitor).
  final Future<String?> Function()? appCheckToken;
  final http.Client _client;

  static String newDeviceId() {
    final r = Random.secure();
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    return List.generate(24, (_) => chars[r.nextInt(chars.length)]).join();
  }

  Future<Map<String, String>> _headers({bool auth = true}) async {
    final h = {'content-type': 'application/json', 'x-device-id': deviceId};
    if (appCheckToken != null) {
      try {
        final ac = await appCheckToken!();
        if (ac != null) h['x-firebase-appcheck'] = ac;
      } catch (_) {/* the server decides (monitor/enforce) */}
    }
    if (auth) {
      final t = await idToken();
      if (t == null) throw HisnApiException(401, 'sign_in_required');
      h['authorization'] = 'Bearer $t';
    }
    return h;
  }

  Map<String, dynamic> _decode(http.Response res) {
    final data = res.body.isEmpty ? <String, dynamic>{} : jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    if (res.statusCode != 200) throw HisnApiException(res.statusCode, '${data['error'] ?? 'error'}', data);
    return data;
  }

  Future<Map<String, dynamic>> get(String path) async {
    final res = await _client.get(Uri.parse('$baseUrl$path'), headers: await _headers()).timeout(const Duration(seconds: 20));
    return _decode(res);
  }

  Future<Map<String, dynamic>> post(String path, Map<String, dynamic> body, {bool auth = true}) async {
    final res = await _client
        .post(Uri.parse('$baseUrl$path'), headers: await _headers(auth: auth), body: jsonEncode(body))
        .timeout(const Duration(seconds: 20));
    return _decode(res);
  }

  /// Headers for the live room WebSocket (web_socket_channel: IOWebSocketChannel.connect(uri, headers: ...)).
  Future<Map<String, String>> socketHeaders() => _headers();
}
