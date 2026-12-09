// GitHub edition (حصن+):  flutter build apk --flavor github -t lib/main_github.dart
import 'app/hisn_app.dart';
import 'features/advanced/update_checker.dart';

Future<void> main() => runHisn(extras: [UpdateChecker(repo: 'OWNER/hisn-releases')]);
