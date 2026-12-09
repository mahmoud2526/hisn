// Google Play edition:  flutter run --flavor play -t lib/main_play.dart
// Does NOT import lib/features/advanced/, so none of that code is in the Play build.
import 'app/hisn_app.dart';

Future<void> main() => runHisn();
