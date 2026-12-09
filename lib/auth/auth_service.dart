// Account sign-in: Google, or email + password with email verification.
// pubspec: firebase_auth, google_sign_in (check pub.dev for current versions).
// Privacy: only the nickname is ever shown to others; the email stays in Firebase Auth.
import 'package:firebase_auth/firebase_auth.dart';
import 'package:google_sign_in/google_sign_in.dart';

class AuthService {
  AuthService({FirebaseAuth? auth, GoogleSignIn? google})
      : _auth = auth ?? FirebaseAuth.instance,
        _google = google ?? GoogleSignIn(scopes: const ['email']);

  final FirebaseAuth _auth;
  final GoogleSignIn _google;

  User? get user => _auth.currentUser;

  Future<User?> signInWithGoogle() async {
    final acc = await _google.signIn();
    if (acc == null) return null; // user closed the picker
    final tokens = await acc.authentication;
    final cred = GoogleAuthProvider.credential(idToken: tokens.idToken, accessToken: tokens.accessToken);
    return (await _auth.signInWithCredential(cred)).user;
  }

  /// New account: password must be 8+ chars with letters and digits (same rule as the onboarding screen).
  Future<User?> signUpWithEmail(String email, String password) async {
    final cred = await _auth.createUserWithEmailAndPassword(email: email.trim(), password: password);
    // Firebase sends a verification link. To match the 6-digit code screen, swap this for a
    // server-sent one-time code (store a hash + 10-minute expiry, max 5 tries).
    await cred.user?.sendEmailVerification();
    return cred.user;
  }

  Future<User?> signInWithEmail(String email, String password) async {
    return (await _auth.signInWithEmailAndPassword(email: email.trim(), password: password)).user;
  }

  Future<bool> reloadVerified() async {
    await _auth.currentUser?.reload();
    return _auth.currentUser?.emailVerified ?? false;
  }

  Future<void> resetPassword(String email) => _auth.sendPasswordResetEmail(email: email.trim());

  /// The ID token goes in an Authorization header to the Hisn server,
  /// so names, groups and streak backups are tied to the account, not the phone.
  Future<String?> idToken() async => _auth.currentUser?.getIdToken();

  /// Delete everything: first the Hisn server data (needs a valid token), then the Firebase user,
  /// so the old sign-in can't be used again. Firebase may ask to sign in again first
  /// (requires-recent-login): show the sign-in, then call this again.
  /// [deleteServerData] = POST /v1/delete-my-data, returns the server's `firebase` field.
  /// The SERVER deletes the Firebase sign-in account (and retries from a queue if Firebase is down),
  /// so a phone that dies half-way can't leave the account behind (Update 22). The phone only tries
  /// too when the server said "queued"; a requires-recent-login error is fine — the queue finishes it.
  Future<void> deleteAccount(Future<String?> Function() deleteServerData) async {
    final firebase = await deleteServerData();
    if (firebase != 'deleted') {
      try {
        await _auth.currentUser?.delete();
      } catch (_) {/* server queue retries */}
    }
    await signOut();
  }

  Future<void> signOut() async {
    await _google.signOut();
    await _auth.signOut();
  }
}
