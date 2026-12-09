// Group chat (forts up to 30 + private groups) and reports, talking to the Hisn server (D1).
// There is no global chat (decision Update 19). Spec: claude/hisn-community-moderation-spec.md
//
// Send pipeline:
//   1) crisis words  -> not sent; show the support card + helpline (never a penalty)
//   2) LocalFilter   -> links, phone numbers, bad words: not sent, show why
//   3) two on-device checks (abuse, sexual): clear or unclear -> not sent, show why, let the user edit
//      Nothing about a blocked message leaves the phone, and a check never gives a warning.
//   4) the server checks again (a modified app could skip 1-3) and stores the message.
// Warnings come from moderators only; 2 warnings = chat ban (7, 14, 30, 90 days): can read, can't send.
// pubspec: http, web_socket_channel
import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:web_socket_channel/io.dart';

import '../ai/hisn_api.dart';
import '../ai/moderation/local_filter.dart';
import '../ai/moderation/text_classifier.dart';

enum SendStatus { sent, blockedClear, blockedUnclear, support, banned, mustRename, needName, verifyEmail, slowDown, offline }

class SendResult {
  final SendStatus status;
  final String? reason;
  final Map<String, dynamic>? message;
  final DateTime? bannedUntil;
  const SendResult(this.status, {this.reason, this.message, this.bannedUntil});

  /// Text above the composer (Arabic; move to ARB files).
  String? get noticeAr {
    switch (status) {
      case SendStatus.blockedClear:
        return reason == 'sexual'
            ? 'الرسالة فيها محتوى مش مناسب للمجتمع، فما اتنشرتش.'
            : (reason == 'link' || reason == 'phone' || reason == 'contact')
                ? 'الروابط وأرقام التليفون وطلب التواصل برّه حصن مش مسموحة، فالرسالة ما اتنشرتش.'
                : 'رسالتك فيها كلام مش مسموح، فما اتنشرتش. عدّلها وابعتها تاني.';
      case SendStatus.blockedUnclear:
        return 'رسالتك ممكن تتفهم غلط، فما اتنشرتش. عدّل الكلمة وابعتها تاني.';
      case SendStatus.banned:
        return 'إنت موقوف عن الكلام في الشات لحد ${bannedUntil?.toLocal()}. تقدر تقرا عادي، وتعترض من «حسابي».';
      case SendStatus.mustRename:
        return 'محتاج تختار اسم جديد الأول.';
      case SendStatus.verifyEmail:
        return 'أكّد إيميلك الأول علشان تتكلم في المجموعة. تقدر تقرا عادي.';
      case SendStatus.slowDown:
        return 'استنى شوية قبل الرسالة الجاية.';
      case SendStatus.offline:
        return 'مفيش نت دلوقتي. الرسالة ما اتبعتتش.';
      default:
        return null;
    }
  }
}

class GroupChatClient {
  GroupChatClient(this.api, this.filter, this.classifier);

  final HisnApi api;
  final LocalFilter filter;
  final TextClassifier classifier;

  // ---------- account ----------
  Future<Map<String, dynamic>> me() => api.get('/v1/me');
  Future<Map<String, dynamic>> setName(String name, {String? gender}) =>
      api.post('/v1/me/name', {'name': name, if (gender != null) 'gender': gender});
  Future<Map<String, dynamic>> checkName(String name) => api.post('/v1/name-check', {'name': name});
  Future<String?> suggestName(String gender) async => (await api.post('/v1/name-suggest', {'gender': gender}))['name'] as String?;
  /// Server side only. Use AuthService.deleteAccount(), which also deletes the Firebase user.
  /// -> 'deleted' (the server also deleted the Firebase account) or 'queued' (it will retry).
  Future<String?> deleteMyData() async => (await api.post('/v1/delete-my-data', {}))['firebase'] as String?;

  // ---------- messages ----------
  /// Latest 100. Messages I reported are already gone from this list (the server skips them).
  Future<List<Map<String, dynamic>>> messages(String room, {int? before}) async {
    final r = await api.get('/v1/rooms/$room/messages${before != null ? '?before=$before' : ''}');
    return (r['messages'] as List).cast<Map<String, dynamic>>();
  }

  SendResult? checkOnPhone(String text) {
    if (LocalFilter.isCrisis(text)) return const SendResult(SendStatus.support, reason: 'self_harm');
    final local = filter.check(text);
    if (!local.allowed) return SendResult(SendStatus.blockedClear, reason: local.reason);
    if (LocalFilter.asksForContact(text)) return const SendResult(SendStatus.blockedClear, reason: 'contact');
    final c = classifier.classify(text);
    if (c.level == CheckLevel.clear) return SendResult(SendStatus.blockedClear, reason: c.label);
    if (c.level == CheckLevel.unclear) return SendResult(SendStatus.blockedUnclear, reason: c.label);
    return null;
  }

  static String newClientId() {
    final r = Random.secure();
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    return List.generate(20, (_) => abc[r.nextInt(abc.length)]).join();
  }

  /// [clientId]: keep the same id when retrying the same message, so it is stored once.
  Future<SendResult> send(String room, String text, {String? clientId}) async {
    final local = checkOnPhone(text.trim());
    if (local != null) return local; // nothing sent
    final id = clientId ?? newClientId();
    try {
      Map<String, dynamic> r;
      try {
        r = await api.post('/v1/rooms/$room/messages', {'text': text.trim(), 'client_id': id});
      } on TimeoutException {
        // one retry with the SAME id: if the first one did arrive, the server returns it instead of a copy
        r = await api.post('/v1/rooms/$room/messages', {'text': text.trim(), 'client_id': id});
      }
      return SendResult(SendStatus.sent, message: (r['message'] as Map).cast<String, dynamic>());
    } on HisnApiException catch (e) {
      switch (e.code) {
        case 'blocked':
          return SendResult(e.body['level'] == 'unclear' ? SendStatus.blockedUnclear : SendStatus.blockedClear, reason: e.body['reason'] as String?);
        case 'support':
          return const SendResult(SendStatus.support, reason: 'self_harm');
        case 'banned':
          final until = e.body['until'];
          return SendResult(SendStatus.banned, bannedUntil: until is num ? DateTime.fromMillisecondsSinceEpoch(until.toInt()) : null);
        case 'must_rename':
          return const SendResult(SendStatus.mustRename);
        case 'need_name':
          return const SendResult(SendStatus.needName);
        case 'verify_email':
          return const SendResult(SendStatus.verifyEmail);
        case 'slow_down':
        case 'daily_limit':
          return const SendResult(SendStatus.slowDown);
        default:
          rethrow;
      }
    } on TimeoutException {
      return const SendResult(SendStatus.offline);
    }
  }

  /// Live events: {type: message|removed|rename, ...}. Listen only; sending goes through [send].
  Future<Stream<Map<String, dynamic>>> live(String room) async {
    final uri = Uri.parse(api.baseUrl.replaceFirst('http', 'ws') + '/v1/rooms/$room/live');
    final ch = IOWebSocketChannel.connect(uri, headers: await api.socketHeaders());
    return ch.stream.map((e) => (jsonDecode(e as String) as Map).cast<String, dynamic>());
  }

  // ---------- reports ----------
  /// reason: insult | sexual | spam | contact | threat | impersonation | other | needs_help
  /// sexual / contact / threat from a verified account -> urgent moderator review after ONE report (Update 22).
  /// A reported message disappears for me at once (remove it from the list locally too).
  /// When a third of the group (at least 3, at most 10) reports it, it is deleted for everyone and a
  /// moderator decides on a warning.
  /// needs_help is not a report: no penalty; the person later sees a gentle support card.
  Future<void> reportMessage(int messageId, String reason) =>
      api.post('/v1/reports', {'target_type': 'message', 'target_id': messageId, 'reason': reason});

  /// Names are only seen inside your group, so you can report a name in your group.
  Future<void> reportName(String authorId, String reason) =>
      api.post('/v1/reports', {'target_type': 'name', 'target_id': authorId, 'reason': reason});

  /// kind: warning (refId = warning id) | ban | name
  Future<void> appeal(String kind, String text, {int? refId}) =>
      api.post('/v1/appeals', {'kind': kind, 'text': text, if (refId != null) 'ref_id': refId});

  // ---------- groups ----------
  Future<Map<String, dynamic>> createGroup(String name, {String kind = 'private', String icon = 'shield', String color = '#5E3A1F'}) =>
      api.post('/v1/groups', {'name': name, 'kind': kind, 'icon': icon, 'color': color});
  Future<Map<String, dynamic>> joinGroup(String code) => api.post('/v1/groups/join', {'code': code});
  Future<void> leaveGroup() => api.post('/v1/groups/leave', {});

  /// Hide this member's messages for me only (they are not told). [block] false undoes it.
  Future<void> blockMember(String authorId, {bool block = true}) => api.post('/v1/blocks', {'user': authorId, 'block': block});
}
