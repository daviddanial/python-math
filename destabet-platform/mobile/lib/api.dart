import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// Base URL of the web/nginx entry point, e.g. http://203.0.113.10:8088 or https://property.example.et
/// Set at build time: `flutter run --dart-define=API_BASE=http://VPS_IP:8088`
const String apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:8088'); // 10.0.2.2 = host from Android emulator

class ApiException implements Exception {
  ApiException(this.status, this.code, this.message);
  final int status;
  final String code;
  final String message;
  @override
  String toString() => message;
}

/// Thin REST client for /api/v1 plus an offline queue for money/parking writes.
class Api {
  Api._(this._prefs);
  static Future<Api> create() async => Api._(await SharedPreferences.getInstance());

  final SharedPreferences _prefs;
  String? get token => _prefs.getString('token');
  String? get role => _prefs.getString('role');

  Map<String, String> get _headers => {
        'content-type': 'application/json',
        if (token != null) 'authorization': 'Bearer $token',
      };

  Uri _u(String path) => Uri.parse('$apiBase/api/v1$path');

  Future<dynamic> _send(String method, String path, [Object? body]) async {
    final req = http.Request(method, _u(path))..headers.addAll(_headers);
    if (body != null) req.body = jsonEncode(body);
    final res = await http.Response.fromStream(await req.send().timeout(const Duration(seconds: 20)));
    final data = res.body.isEmpty ? null : jsonDecode(utf8.decode(res.bodyBytes));
    if (res.statusCode >= 400) {
      throw ApiException(res.statusCode, (data?['error'] ?? 'error') as String, (data?['message'] ?? res.reasonPhrase ?? 'Error') as String);
    }
    return data;
  }

  Future<dynamic> get(String path) => _send('GET', path);
  Future<dynamic> post(String path, Object body) => _send('POST', path, body);

  Future<void> login(String username, String password) async {
    final r = await post('/auth/login', {'username': username, 'password': password}) as Map<String, dynamic>;
    await _prefs.setString('token', r['token'] as String);
    await _prefs.setString('role', r['user']['role'] as String);
  }

  Future<void> logout() async {
    await _prefs.remove('token');
    await _prefs.remove('role');
  }

  // ---- offline queue -------------------------------------------------------------------------
  // Rent/bill/parking writes carry an idempotency key, so replaying after a lost response never double-charges.

  static String newKey() {
    final r = Random.secure();
    return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  }

  List<Map<String, dynamic>> get pending =>
      (_prefs.getStringList('queue') ?? []).map((s) => jsonDecode(s) as Map<String, dynamic>).toList();

  Future<void> _savePending(List<Map<String, dynamic>> q) => _prefs.setStringList('queue', q.map(jsonEncode).toList());

  /// Try to send now; if the network is down, keep it in the queue. Server-side rejections (4xx) are thrown, not queued.
  Future<bool> postOrQueue(String path, Map<String, dynamic> body) async {
    body.putIfAbsent('idempotencyKey', newKey);
    try {
      await post(path, body);
      return true;
    } on ApiException {
      rethrow;
    } catch (_) {
      await _savePending([...pending, {'path': path, 'body': body}]);
      return false;
    }
  }

  /// Replays queued writes in order. Returns (sent, failed-with-error messages).
  Future<(int, List<String>)> flush() async {
    final q = pending;
    final keep = <Map<String, dynamic>>[];
    final errors = <String>[];
    var sent = 0;
    for (final item in q) {
      try {
        await post(item['path'] as String, item['body'] as Map<String, dynamic>);
        sent++;
      } on ApiException catch (e) {
        errors.add('${item['path']}: ${e.message}'); // rejected by server: drop and report
      } catch (_) {
        keep.add(item); // still offline
      }
    }
    await _savePending(keep);
    return (sent, errors);
  }
}
