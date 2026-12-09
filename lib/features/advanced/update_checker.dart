// GitHub edition only (imported from main_github.dart, never from the Play entry point).
// Checks GitHub Releases for a newer signed APK, downloads it, checks SHA-256 against the
// release's SHA256SUMS file, then hands it to Android's installer (src/github/.../ApkInstaller.kt),
// which checks the checksum again and shows the system confirmation. Android refuses an APK
// signed with a different key, so a fake release can't replace the app.
// pubspec: http, crypto (+ path_provider for the cache dir, package_info_plus for the current version)
import 'dart:io';

import 'package:crypto/crypto.dart' show sha256;
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'dart:convert';

class UpdateInfo {
  UpdateInfo(this.version, this.apkUrl, this.sha256, this.notes);
  final String version;
  final String apkUrl;
  final String sha256;
  final String notes;
}

class UpdateChecker {
  UpdateChecker({this.repo = 'OWNER/hisn-releases', http.Client? client}) : _http = client ?? http.Client();

  /// Public releases repository (the source code can stay private — Update 21).
  final String repo;
  final http.Client _http;
  static const _channel = MethodChannel('hisn/installer');

  /// Null when there is nothing newer than [currentVersion] (e.g. "1.4.0").
  Future<UpdateInfo?> check(String currentVersion) async {
    final r = await _http.get(Uri.parse('https://api.github.com/repos/$repo/releases/latest'),
        headers: {'accept': 'application/vnd.github+json'}).timeout(const Duration(seconds: 20));
    if (r.statusCode != 200) return null;
    final rel = jsonDecode(r.body) as Map<String, dynamic>;
    final version = (rel['tag_name'] as String).replaceFirst(RegExp('^v'), '');
    if (!_newer(version, currentVersion)) return null;
    final assets = (rel['assets'] as List).cast<Map<String, dynamic>>();
    String? url(bool Function(String) f) {
      for (final a in assets) {
        if (f(a['name'] as String)) return a['browser_download_url'] as String;
      }
      return null;
    }
    final apk = url((n) => n.endsWith('-github-release.apk'));
    final sums = url((n) => n == 'SHA256SUMS');
    if (apk == null || sums == null) return null;
    final sumsBody = (await _http.get(Uri.parse(sums))).body;
    final apkName = apk.split('/').last;
    final line = const LineSplitter().convert(sumsBody).firstWhere((l) => l.trim().endsWith(apkName), orElse: () => '');
    final sha = line.split(RegExp(r'\s+')).first.toLowerCase();
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(sha)) return null;
    return UpdateInfo(version, apk, sha, (rel['body'] as String?) ?? '');
  }

  /// Downloads to [dir] (app cache), checks SHA-256, asks Android to install (the user confirms).
  Future<void> install(UpdateInfo u, Directory dir) async {
    final file = File('${dir.path}/hisn-update.apk');
    final res = await _http.get(Uri.parse(u.apkUrl)).timeout(const Duration(minutes: 5));
    if (res.statusCode != 200) throw Exception('download_failed');
    await file.writeAsBytes(res.bodyBytes, flush: true);
    if (sha256.convert(res.bodyBytes).toString() != u.sha256) {
      await file.delete();
      throw Exception('checksum_mismatch');
    }
    await _channel.invokeMethod('install', {'path': file.path, 'sha256': u.sha256});
  }

  static bool _newer(String a, String b) {
    List<int> p(String v) => v.split(RegExp(r'[.+-]')).take(3).map((x) => int.tryParse(x) ?? 0).toList();
    final x = p(a), y = p(b);
    for (var i = 0; i < 3; i++) {
      final xi = i < x.length ? x[i] : 0, yi = i < y.length ? y[i] : 0;
      if (xi != yi) return xi > yi;
    }
    return false;
  }
}
