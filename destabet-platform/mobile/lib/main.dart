import 'package:flutter/material.dart';

import 'api.dart';
import 'building_view.dart';
import 'login_photos.dart';
import 'ethiopian.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(DestabetApp(api: await Api.create()));
}

class DestabetApp extends StatefulWidget {
  const DestabetApp({super.key, required this.api});
  final Api api;
  @override
  State<DestabetApp> createState() => _DestabetAppState();
}

class _DestabetAppState extends State<DestabetApp> {
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Property',
      theme: ThemeData(colorSchemeSeed: const Color(0xFF2F5FB3), useMaterial3: true),
      home: widget.api.token == null
          ? LoginScreen(api: widget.api, onDone: () => setState(() {}))
          : HomeScreen(api: widget.api, onLogout: () async { await widget.api.logout(); setState(() {}); }),
    );
  }
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.onDone});
  final Api api;
  final VoidCallback onDone;
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _user = TextEditingController();
  final _pass = TextEditingController();
  String? _error;
  bool _busy = false;

  Future<void> _login() async {
    setState(() { _busy = true; _error = null; });
    try {
      await widget.api.login(_user.text.trim(), _pass.text);
      widget.onDone();
    } catch (e) {
      setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: ListView(padding: EdgeInsets.zero, children: [
          SizedBox(height: MediaQuery.of(context).size.height * 0.42, child: LoginPhotos(api: widget.api)),
          Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 360),
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text('Sign in', style: Theme.of(context).textTheme.headlineMedium),
                Text(apiBase, style: Theme.of(context).textTheme.bodySmall),
                TextField(controller: _user, decoration: const InputDecoration(labelText: 'Username')),
                TextField(controller: _pass, decoration: const InputDecoration(labelText: 'Password'), obscureText: true, onSubmitted: (_) => _login()),
                const SizedBox(height: 16),
                if (_error != null) Text(_error!, style: const TextStyle(color: Colors.red)),
                FilledButton(onPressed: _busy ? null : _login, child: const Text('Login')),
              ]),
            ),
          ),
        ),
        ]),
      );
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.api, required this.onLogout});
  final Api api;
  final VoidCallback onLogout;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  int _tab = 0;
  String _company = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _sync();
    widget.api.get('/me').then((me) {
      if (mounted) setState(() => _company = ((me as Map<String, dynamic>)['company'] as Map<String, dynamic>)['name'] as String);
    }).catchError((_) {});
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _sync();
  }

  Future<void> _sync() async {
    if (widget.api.pending.isEmpty) return;
    final (sent, errors) = await widget.api.flush();
    if (!mounted) return;
    final msg = [if (sent > 0) 'Synced $sent queued payment(s)', ...errors].join('\n');
    if (msg.isNotEmpty) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final pages = [BuildingView(api: widget.api), TenantsList(api: widget.api), ParkingScreen(api: widget.api)];
    return Scaffold(
      appBar: AppBar(
        title: Text('${_company.isEmpty ? 'Property' : _company} · ${ethLabel(DateTime.now().toUtc().add(const Duration(hours: 3)).toIso8601String())}'),
        actions: [
          if (widget.api.pending.isNotEmpty)
            IconButton(onPressed: _sync, icon: Badge(label: Text('${widget.api.pending.length}'), child: const Icon(Icons.sync))),
          IconButton(onPressed: widget.onLogout, icon: const Icon(Icons.logout)),
        ],
      ),
      body: IndexedStack(index: _tab, children: pages),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.apartment), label: 'Building'),
          NavigationDestination(icon: Icon(Icons.people), label: 'Tenants'),
          NavigationDestination(icon: Icon(Icons.local_parking), label: 'Parking'),
        ],
      ),
    );
  }
}

class TenantsList extends StatefulWidget {
  const TenantsList({super.key, required this.api});
  final Api api;
  @override
  State<TenantsList> createState() => _TenantsListState();
}

class _TenantsListState extends State<TenantsList> {
  String _filter = 'all';
  Future<dynamic>? _future;

  @override
  void initState() {
    super.initState();
    _future = widget.api.get('/tenants?filter=$_filter');
  }

  @override
  Widget build(BuildContext context) => Column(children: [
        Padding(
          padding: const EdgeInsets.all(8),
          child: DropdownButton<String>(
            value: _filter,
            items: const {'all': 'All Tenants', 'rent_remaining': 'Rent Remaining', 'rent_passed': 'Rent Passed', 'bill_remaining': 'Bill Remaining', 'bill_passed': 'Bill Passed'}
                .entries.map((e) => DropdownMenuItem(value: e.key, child: Text(e.value))).toList(),
            onChanged: (v) => setState(() { _filter = v!; _future = widget.api.get('/tenants?filter=$_filter'); }),
          ),
        ),
        Expanded(
          child: FutureBuilder<dynamic>(
            future: _future,
            builder: (context, snap) {
              if (snap.hasError) return Center(child: Text('${snap.error}'));
              if (!snap.hasData) return const Center(child: CircularProgressIndicator());
              final rows = (snap.data as List).cast<Map<String, dynamic>>();
              return ListView.separated(
                itemCount: rows.length,
                separatorBuilder: (_, _) => const Divider(height: 1),
                itemBuilder: (_, i) {
                  final t = rows[i];
                  final leases = (t['leases'] as List).cast<Map<String, dynamic>>();
                  final l = leases.isEmpty ? null : leases.first;
                  final rentDays = l?['rentDays'] as int?;
                  return ListTile(
                    title: Text('${t['fullName']} · ${leases.map((x) => x['unitNumber']).join(', ')}'),
                    subtitle: Text('${t['phone']} · rent ${daysLabel(rentDays)} · contract ${daysLabel(l?['contractDays'] as int?)}'),
                    // ⚑ red = rent overdue now; amber = paid late 2+ times in the last 12 months (same rule as the web).
                    trailing: t['lateFlag'] == 'overdue'
                        ? Tooltip(message: 'Late ${t['overdueDays']} days', child: const Icon(Icons.flag, color: Colors.red))
                        : t['lateFlag'] == 'repeat_late'
                            ? Tooltip(message: 'Paid late ${t['latePayments12m']}× in 12 months', child: const Icon(Icons.flag, color: Colors.orange))
                            : null,
                    onTap: l == null
                        ? null
                        : () => showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => CollectRentSheet(api: widget.api, leaseId: l['leaseId'] as int)),
                  );
                },
              );
            },
          ),
        ),
      ]);
}

class ParkingScreen extends StatefulWidget {
  const ParkingScreen({super.key, required this.api});
  final Api api;
  @override
  State<ParkingScreen> createState() => _ParkingScreenState();
}

class _ParkingScreenState extends State<ParkingScreen> {
  Future<dynamic>? _future;
  void _reload() => setState(() => _future = widget.api.get('/parking?status=on_parking'));

  @override
  void initState() {
    super.initState();
    _reload();
  }

  Future<void> _add() async {
    final plate = TextEditingController(), car = TextEditingController(), space = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Add Parking'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: plate, decoration: const InputDecoration(labelText: 'Car Plate*')),
          TextField(controller: car, decoration: const InputDecoration(labelText: 'Car Name')),
          TextField(controller: space, decoration: const InputDecoration(labelText: 'Parking Space ID')),
        ]),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Add Parking'))],
      ),
    );
    if (ok != true) return;
    try {
      final sent = await widget.api.postOrQueue('/parking', {
        'plate': plate.text, 'carName': car.text.isEmpty ? null : car.text, 'spaceId': space.text.isEmpty ? null : space.text,
        'timeIn': DateTime.now().toUtc().toIso8601String(),
      });
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(sent ? 'Car checked in' : 'Offline: queued')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
    _reload();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        floatingActionButton: FloatingActionButton(onPressed: _add, child: const Icon(Icons.add)),
        body: FutureBuilder<dynamic>(
          future: _future,
          builder: (context, snap) {
            if (snap.hasError) return Center(child: Text('${snap.error}'));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            final rows = (snap.data as List).cast<Map<String, dynamic>>();
            if (rows.isEmpty) return const Center(child: Text('No cars on parking'));
            return ListView(
              children: rows
                  .map((p) => ListTile(
                        title: Text('${p['plate']} · ${p['carName'] ?? ''}'),
                        subtitle: Text('Space ${p['spaceId'] ?? '—'} · in ${DateTime.parse(p['timeIn'] as String).toLocal()}'),
                        trailing: TextButton(
                          onPressed: () async {
                            try {
                              await widget.api.post('/parking/${p['id']}/exit', {});
                            } catch (e) {
                              if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                            }
                            _reload();
                          },
                          child: const Text('Exit'),
                        ),
                      ))
                  .toList(),
            );
          },
        ),
      );
}
