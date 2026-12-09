// Splash (design board Splash): 2-second loading bar, then the logo rises in with «حمايتك، بإرادتك.»
// and continues by itself to the setup (first time) or Home.
import 'dart:async';

import 'package:flutter/material.dart';

import 'logo.dart';

class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key, required this.onDone});
  final VoidCallback onDone;
  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> with SingleTickerProviderStateMixin {
  static const bg = Color(0xFFF4EBDD);
  static const fg = Color(0xFF5A3A22);
  late final AnimationController load = AnimationController(vsync: this, duration: const Duration(seconds: 2))..forward();
  bool ready = false;
  Timer? t1, t2;

  @override
  void initState() {
    super.initState();
    t1 = Timer(const Duration(seconds: 2), () => setState(() => ready = true));
    t2 = Timer(const Duration(milliseconds: 3600), _finish);
  }

  bool _finished = false;
  void _finish() {
    if (_finished) return;
    _finished = true;
    t2?.cancel();
    widget.onDone();
  }

  @override
  void dispose() {
    t1?.cancel();
    t2?.cancel();
    load.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: bg,
      body: Center(
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 800),
          transitionBuilder: (c, a) => FadeTransition(
            opacity: a,
            child: SlideTransition(position: Tween(begin: const Offset(0, .05), end: Offset.zero).animate(a), child: c),
          ),
          child: !ready
              ? Container(
                  key: const ValueKey('load'),
                  width: 160,
                  height: 6,
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(999), border: Border.all(color: fg)),
                  clipBehavior: Clip.antiAlias,
                  child: AnimatedBuilder(
                    animation: load,
                    builder: (_, __) => FractionallySizedBox(
                      alignment: AlignmentDirectional.centerStart,
                      widthFactor: Curves.easeOut.transform(load.value),
                      child: Container(color: fg),
                    ),
                  ),
                )
              : Column(key: const ValueKey('logo'), mainAxisSize: MainAxisSize.min, children: [
                  const HisnLogo(scale: 1.25),
                  const SizedBox(height: 40),
                  const Text('حمايتك، بإرادتك.', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: fg)),
                  const SizedBox(height: 14),
                  OutlinedButton(
                    onPressed: _finish,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: fg,
                      side: const BorderSide(color: fg),
                      minimumSize: const Size(0, 48),
                      padding: const EdgeInsets.symmetric(horizontal: 28),
                      shape: const StadiumBorder(),
                    ),
                    child: const Text('متابعة', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                  ),
                ]),
        ),
      ),
    );
  }
}
