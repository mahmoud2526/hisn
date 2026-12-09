// The chosen logo (design board LogoMark, option 1): a three-tower castle above «حصـــن» in Aref Ruqaa,
// and «HISN» letter-spaced under it. Color #5A3A22 on cream #F4EBDD.
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class HisnLogo extends StatelessWidget {
  const HisnLogo({super.key, this.scale = 1, this.color = const Color(0xFF5A3A22), this.bg = const Color(0xFFF4EBDD)});
  final double scale;
  final Color color;
  final Color bg;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'شعار حصن',
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(width: 120 * scale, height: 46 * scale, child: CustomPaint(painter: _Castle(color, bg))),
        Transform.translate(
          offset: Offset(0, -20 * scale),
          child: Text('حصـــن',
              style: GoogleFonts.arefRuqaa(fontSize: 80 * scale, fontWeight: FontWeight.w700, height: 1.1, color: color)),
        ),
        Transform.translate(
          offset: Offset(0, -20 * scale),
          child: Text('HISN',
              textDirection: TextDirection.ltr,
              style: TextStyle(fontSize: 12 * scale, letterSpacing: 6 * scale, color: color)),
        ),
      ]),
    );
  }
}

class _Castle extends CustomPainter {
  _Castle(this.color, this.bg);
  final Color color;
  final Color bg;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 120, size.height / 46);
    final p = Paint()..color = color;
    const rects = [
      [10, 16, 26, 30], [10, 8, 6, 9], [20, 8, 6, 9], [30, 8, 6, 9],
      [44, 8, 32, 38], [44, 0, 7, 9], [56.5, 0, 7, 9], [69, 0, 7, 9],
      [84, 16, 26, 30], [84, 8, 6, 9], [94, 8, 6, 9], [104, 8, 6, 9],
    ];
    for (final r in rects) {
      canvas.drawRect(Rect.fromLTWH(r[0].toDouble(), r[1].toDouble(), r[2].toDouble(), r[3].toDouble()), p);
    }
    // arched gate
    final gate = Path()
      ..moveTo(54, 46)
      ..lineTo(54, 36)
      ..arcToPoint(const Offset(66, 36), radius: const Radius.circular(6))
      ..lineTo(66, 46)
      ..close();
    canvas.drawPath(gate, Paint()..color = bg);
  }

  @override
  bool shouldRepaint(covariant _Castle old) => old.color != color || old.bg != bg;
}
