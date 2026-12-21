import 'dart:async';

import 'package:flutter/material.dart';

import 'api.dart';

/// Building photos set by the admin (web → Settings → Login page photos), cross-fading every 5 s on the sign-in screen.
/// GET /api/v1/public/branding needs no login. Without photos it shows the company name on a plain colour.
class LoginPhotos extends StatefulWidget {
  const LoginPhotos({super.key, required this.api});
  final Api api;
  @override
  State<LoginPhotos> createState() => _LoginPhotosState();
}

class _LoginPhotosState extends State<LoginPhotos> {
  List<Map<String, dynamic>> _photos = const [];
  String _name = '';
  String _tagline = '';
  int _i = 0;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    widget.api.get('/public/branding').then((b) {
      if (!mounted || b is! Map) return;
      setState(() {
        _name = '${b['company']?['name'] ?? ''}';
        _tagline = '${b['company']?['tagline'] ?? ''}';
        _photos = List<Map<String, dynamic>>.from((b['photos'] as List? ?? const []).map((p) => Map<String, dynamic>.from(p as Map)));
      });
      if (_photos.length > 1) {
        _timer = Timer.periodic(const Duration(seconds: 5), (_) => setState(() => _i = (_i + 1) % _photos.length));
      }
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final caption = _photos.isEmpty ? _tagline : '${_photos[_i]['caption'] ?? _tagline}';
    return Stack(fit: StackFit.expand, children: [
      const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(colors: [Color(0xFF2F5FB3), Color(0xFF1D2330)]))),
      for (var k = 0; k < _photos.length; k++)
        AnimatedOpacity(
          opacity: k == _i ? 1 : 0,
          duration: const Duration(milliseconds: 1200),
          child: Image.network('$apiBase${_photos[k]['url']}', fit: BoxFit.cover,
              semanticLabel: '${_photos[k]['caption'] ?? '$_name photo ${k + 1}'}',
              errorBuilder: (_, __, ___) => const SizedBox.shrink()),
        ),
      Align(
        alignment: Alignment.bottomLeft,
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(20, 40, 20, 36),
          decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.transparent, Color(0xA6000000)])),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(_name, style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w700)),
            if (caption.isNotEmpty) Text(caption, style: const TextStyle(color: Colors.white70)),
          ]),
        ),
      ),
    ]);
  }
}
