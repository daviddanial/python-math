import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:model_viewer_plus/model_viewer_plus.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'api.dart';
import 'ethiopian.dart';

const _statusColors = <String, List<double>>{
  'free': [0.18, 0.62, 0.36, 1],
  'occupied': [0.29, 0.48, 0.82, 1],
  'rent_due_soon': [0.88, 0.65, 0.15, 1],
  'rent_overdue': [0.84, 0.27, 0.27, 1],
  'contract_expired': [0.56, 0.36, 0.82, 1],
  'under_maintenance': [0.48, 0.48, 0.48, 1],
  'unknown': [0.8, 0.8, 0.8, 1],
};

/// JS injected next to `<model-viewer>`, which cannot pick nodes, so picking uses materials:
/// every unit has its own material `MAT_UNIT_<n>` and every floor slab `MAT_FLR_<key>` (blender/build_from_layout.py).
const _bridgeJs = r'''
// Decoders from our own server instead of Google's CDN (must run before the model-viewer module initialises).
self.ModelViewerElement = Object.assign(self.ModelViewerElement || {}, {
  dracoDecoderLocation: '__BASE__/draco/',
  ktx2TranscoderLocation: '__BASE__/basis/'
});
(function () {
  const mv = document.querySelector('model-viewer');
  let pendingColors = null;
  function paint() {
    if (!pendingColors || !mv.model) return;
    for (const [unit, rgba] of Object.entries(pendingColors)) {
      const mat = mv.model.materials.find((m) => m.name === 'MAT_UNIT_' + unit);
      if (mat) mat.pbrMetallicRoughness.setBaseColorFactor(rgba);
    }
    // the facade (glass, and facade photos of no-AutoCAD models) hides interior units on phones: make it invisible
    for (const m of mv.model.materials) {
      if (m.name.indexOf('MAT_SHELL_GLASS') === 0 || m.name.indexOf('MAT_SHELL_PHOTO') === 0) {
        if (m.setAlphaMode) m.setAlphaMode('BLEND');
        m.pbrMetallicRoughness.setBaseColorFactor([1, 1, 1, 0]);
      }
    }
  }
  window.applyStatus = function (json) { pendingColors = JSON.parse(json); paint(); };
  mv.addEventListener('load', paint);
  mv.addEventListener('click', function (e) {
    const m = mv.materialFromPoint(e.clientX, e.clientY);
    if (!m) return;
    if (m.name.indexOf('MAT_UNIT_') === 0) UnitTap.postMessage('unit:' + m.name.slice(9));
    else if (m.name.indexOf('MAT_FLR_') === 0) UnitTap.postMessage('floor:' + m.name.slice(8));
  });
})();
''';

class BuildingView extends StatefulWidget {
  const BuildingView({super.key, required this.api});
  final Api api;
  @override
  State<BuildingView> createState() => _BuildingViewState();
}

class _BuildingViewState extends State<BuildingView> {
  String building = 'destabet'; // replaced by the server's building (GET /me) in _load
  String _buildingName = 'Building';
  String? _modelUrl;
  bool _approximate = false; // model built from a photo + rough sizes (cad/rough_to_layout.py), not measured plans
  String? _error;
  WebViewController? _web;
  Map<String, dynamic> _status = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final me = await widget.api.get('/me') as Map<String, dynamic>;
      final b = me['building'] as Map<String, dynamic>?;
      if (b != null) {
        building = b['code'] as String;
        _buildingName = b['name'] as String;
      }
      final m = await widget.api.get('/buildings/$building/model') as Map<String, dynamic>;
      final s = await widget.api.get('/buildings/$building/unit-status') as Map<String, dynamic>;
      setState(() {
        _modelUrl = '$apiBase${m['url']}';
        _approximate = m['geometrySource'] == 'rough';
        _status = (s['units'] as Map<String, dynamic>);
      });
      _paint();
    } on ApiException catch (e) {
      setState(() => _error = e.status == 404 ? 'No 3D model registered yet (run scripts/build_3d.sh on the server).' : e.message);
    } catch (e) {
      setState(() => _error = 'Cannot reach $apiBase ($e)');
    }
  }

  void _paint() {
    final colors = _status.map((unit, v) => MapEntry(unit, _statusColors[(v as Map)['status']] ?? _statusColors['unknown']!));
    _web?.runJavaScript('window.applyStatus && window.applyStatus(${jsonEncode(jsonEncode(colors))})');
  }

  Future<void> _onTap(String msg) async {
    if (msg.startsWith('floor:')) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Floor ${msg.substring(6)} selected')));
      return;
    }
    final unit = msg.substring(5);
    try {
      final s = await widget.api.get('/buildings/$building/units/$unit/summary') as Map<String, dynamic>;
      if (!mounted) return;
      await showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => UnitSheet(api: widget.api, summary: s));
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!)));
    if (_modelUrl == null) return const Center(child: CircularProgressIndicator());
    return Column(children: [
      if (_approximate)
        Container(
          width: double.infinity,
          color: const Color(0xFFFFF3CD),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          child: const Text('Approximate layout (not measured): unit positions and sizes are indicative only.',
              style: TextStyle(fontSize: 12, color: Color(0xFF7A5A00))),
        ),
      Expanded(
        child: ModelViewer(
          src: _modelUrl!,
          alt: '$_buildingName 3D model',
          cameraControls: true,
          backgroundColor: const Color(0xFFE9EDF3),
          relatedJs: _bridgeJs.replaceAll('__BASE__', apiBase),
          javascriptChannels: {
            JavascriptChannel('UnitTap', onMessageReceived: (JavaScriptMessage m) => _onTap(m.message)),
          },
          onWebViewCreated: (c) {
            _web = c;
            Future.delayed(const Duration(seconds: 2), _paint); // in case the model loaded before colours arrived
          },
        ),
      ),
      Wrap(
        spacing: 10,
        children: _statusColors.entries
            .map((e) => Chip(
                  avatar: CircleAvatar(backgroundColor: Color.fromRGBO((e.value[0] * 255).round(), (e.value[1] * 255).round(), (e.value[2] * 255).round(), 1)),
                  label: Text(e.key.replaceAll('_', ' '), style: const TextStyle(fontSize: 11)),
                ))
            .toList(),
      ),
    ]);
  }
}

class UnitSheet extends StatelessWidget {
  const UnitSheet({super.key, required this.api, required this.summary});
  final Api api;
  final Map<String, dynamic> summary;

  @override
  Widget build(BuildContext context) {
    final unit = summary['unit'] as Map<String, dynamic>;
    final lease = summary['lease'] as Map<String, dynamic>?;
    final tenant = summary['tenant'] as Map<String, dynamic>?;
    final canCollect = ['admin', 'manager', 'accountant', 'collector'].contains(api.role);
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Unit ${unit['unitNumber']} · ${summary['displayStatus'].toString().replaceAll('_', ' ')}', style: Theme.of(context).textTheme.titleLarge),
        Text('${unit['floorName']} · ETB ${unit['rentGross']} / month'),
        const SizedBox(height: 8),
        if (tenant != null) Text('${tenant['fullName']}${tenant['phone'] != null ? ' · ${tenant['phone']}' : ''}', style: const TextStyle(fontWeight: FontWeight.bold)),
        if (tenant == null) const Text('Free unit'),
        if (lease != null) ...[
          Text('Rent: ${daysLabel(lease['rentDays'] as int?)}'),
          Text('Bill: ${daysLabel(lease['billDays'] as int?, empty: 'No bill date')}'),
          Text('Contract: ${daysLabel(lease['contractDays'] as int?)} (ends ${ethLabel(lease['endDate'] as String)})'),
        ],
        if ((summary['openPenalties'] as List).isNotEmpty) Text('Open penalties: ${(summary['openPenalties'] as List).length}', style: const TextStyle(color: Colors.red)),
        const SizedBox(height: 12),
        if (lease != null && canCollect)
          FilledButton(
            onPressed: () => showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => CollectRentSheet(api: api, leaseId: lease['leaseId'] as int)),
            child: const Text('Collect Rent'),
          ),
      ]),
    );
  }
}

class CollectRentSheet extends StatefulWidget {
  const CollectRentSheet({super.key, required this.api, required this.leaseId});
  final Api api;
  final int leaseId;
  @override
  State<CollectRentSheet> createState() => _CollectRentSheetState();
}

class _CollectRentSheetState extends State<CollectRentSheet> {
  int _months = 1;
  Map<String, dynamic>? _quote;
  String _method = 'cash';
  final _amount = TextEditingController();
  final _txn = TextEditingController();
  final _fs = TextEditingController();
  bool _receipt = false;
  String? _error;
  final String _key = Api.newKey(); // one key per form: retries never double-charge

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  Future<void> _fetch() async {
    try {
      final q = await widget.api.get('/leases/${widget.leaseId}/rent-quote?months=$_months') as Map<String, dynamic>;
      setState(() {
        _quote = q;
        _amount.text = '${q['amountDue']}';
        _error = q['exceedsLease'] == true ? 'Lease ends ${q['leaseEnd']} — renew before collecting for later dates.' : null;
      });
    } catch (e) {
      setState(() => _error = '$e');
    }
  }

  Future<void> _save() async {
    final q = _quote!;
    try {
      final sentNow = await widget.api.postOrQueue('/leases/${widget.leaseId}/rent-payments', {
        'periodFrom': q['from'], 'periodTo': q['to'], 'amountPaid': double.parse(_amount.text), 'method': _method,
        'transactionId': _txn.text.trim().isEmpty ? null : _txn.text.trim(),
        'fsNumber': _fs.text.trim().isEmpty ? null : _fs.text.trim(),
        'receiptTaken': _receipt, 'idempotencyKey': _key,
      });
      if (!mounted) return;
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(sentNow ? 'Rent recorded' : 'Offline: saved, will sync later')));
    } catch (e) {
      setState(() => _error = '$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _quote;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Collect Rent', style: Theme.of(context).textTheme.titleLarge),
          Row(children: [
            const Text('Months'),
            IconButton(onPressed: _months > 1 ? () { setState(() => _months--); _fetch(); } : null, icon: const Icon(Icons.remove)),
            Text('$_months'),
            IconButton(onPressed: () { setState(() => _months++); _fetch(); }, icon: const Icon(Icons.add)),
          ]),
          if (q != null) ...[
            Text('From ${q['from']} · ${ethLabel(q['from'] as String)}'),
            Text('To ${q['to']} · ${ethLabel(q['to'] as String)}'),
            Text('Paid days ${q['paidDays']} · Total ETB ${q['amountDue']}'),
          ],
          TextField(controller: _amount, decoration: const InputDecoration(labelText: 'Amount Paid*'), keyboardType: TextInputType.number),
          DropdownButtonFormField<String>(
            initialValue: _method,
            decoration: const InputDecoration(labelText: 'Payment Method*'),
            items: const ['cash', 'bank_transfer', 'cheque', 'telebirr', 'cbe_birr', 'other_mobile_money', 'card', 'other']
                .map((m) => DropdownMenuItem(value: m, child: Text(m.replaceAll('_', ' '))))
                .toList(),
            onChanged: (v) => setState(() => _method = v ?? 'cash'),
          ),
          TextField(controller: _txn, decoration: InputDecoration(labelText: _method == 'cash' ? 'Transaction ID' : 'Transaction ID*')),
          TextField(controller: _fs, decoration: const InputDecoration(labelText: 'FS Number (optional)')),
          CheckboxListTile(value: _receipt, onChanged: (v) => setState(() => _receipt = v ?? false), title: const Text('Receipt taken')),
          if (_error != null) Text(_error!, style: const TextStyle(color: Colors.red)),
          FilledButton(onPressed: q == null || q['exceedsLease'] == true ? null : _save, child: const Text('Collect Rent')),
        ]),
      ),
    );
  }
}
