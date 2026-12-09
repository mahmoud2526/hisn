// Which edition is running (Update 21). Set by the Android product flavor:
//   flutter run --flavor play   -t lib/main_play.dart
//   flutter run --flavor github -t lib/main_github.dart
// `appFlavor` (package:flutter/services.dart, Flutter 3.16+) is the flavor name.
//
// Rule: ALL recovery, privacy and safety features exist in BOTH editions. The Play edition is a
// complete recovery app; the GitHub edition only adds more detailed protection settings and its
// own updater. Advanced-only Dart code lives in lib/features/advanced/ and is imported ONLY from
// main_github.dart, so it is not compiled into the Play build at all.
import 'package:flutter/services.dart' show appFlavor;

enum Edition { play, github }

class EditionInfo {
  const EditionInfo(this.edition);
  final Edition edition;

  static EditionInfo get current => EditionInfo(appFlavor == 'github' ? Edition.github : Edition.play);

  bool get isPlay => edition == Edition.play;

  /// Store updates vs. the app's own updater.
  bool get selfUpdates => edition == Edition.github;

  /// Screen Guard sensitivity / scan-rate controls (ScreenGuardConfig threshold, safeFloor).
  /// Play edition uses the tested defaults.
  bool get advancedScanSettings => edition == Edition.github;

  /// Custom blocklists (user-added sites). Both editions block the shared list.
  bool get customBlocklists => edition == Edition.github;

  /// Commitment Mode (friction + optional recovery partner) is in BOTH editions.
  /// Neither edition blocks an adult from uninstalling or turning protection off.
  bool get commitmentMode => true;

  /// Firebase App Check provider: Play Integrity on Play; the GitHub edition registers its own
  /// Firebase app id (server: APP_CHECK_APP_IDS lists both).
  String get appCheckProvider => isPlay ? 'playIntegrity' : 'github';
}
