// Blocklist sync with the Hisn server: downloads only what changed since the local version.
// The list stays on the phone, so the sites a user opens are never sent anywhere.
import 'dart:convert';
import 'package:http/http.dart' as http;

abstract class BlocklistStore {
  Future<int> version();
  Future<void> apply({required int version, required List<String> add, required List<String> remove});
  Future<void> replaceAll({required int version, required Stream<String> domains});
}

class BlocklistSync {
  BlocklistSync({required this.baseUrl, required this.deviceId, required this.store});
  final String baseUrl;
  final String deviceId;
  final BlocklistStore store;

  /// Schedule every 6 hours with WorkManager (requires network, battery not low).
  Future<int> run() async {
    final since = await store.version();
    final res = await http.post(
      Uri.parse('$baseUrl/v1/blocklist'),
      headers: {'content-type': 'application/json', 'x-device-id': deviceId}, // no account needed
      body: jsonEncode({'since': since}),
    );
    if (res.statusCode != 200) return since;
    final j = jsonDecode(res.body) as Map<String, dynamic>;
    final version = (j['version'] as num).toInt();
    if (j['upToDate'] == true) return version;
    if (j['full'] == true && j['snapshotUrl'] != null) {
      final snap = await http.Client().send(http.Request('GET', Uri.parse(j['snapshotUrl'] as String)));
      final lines = snap.stream.transform(utf8.decoder).transform(const LineSplitter());
      await store.replaceAll(version: version, domains: lines.where((l) => l.isNotEmpty && !l.startsWith('#')));
      return version;
    }
    await store.apply(
      version: version,
      add: List<String>.from(j['add'] as List? ?? const []),
      remove: List<String>.from(j['remove'] as List? ?? const []),
    );
    return version;
  }
}
