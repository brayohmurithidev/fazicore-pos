// Offline-made changes (stock adjustments) wait here and are sent to POST /sync/ops
// when the connection is back. Each carries its own id, so a retry is never applied twice.
//
// Kept as a JSON list in the sync_meta table, so no database change is needed.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';

import '../../core/api_client.dart';
import '../../core/db/app_database.dart';

const _kOutbox = 'outbox_v1';
const _kOutboxRejected = 'outbox_rejected_v1';
const _uuid = Uuid();

/// True when the request never got an answer (no connection, timeout).
bool isNoConnection(Object e) =>
    e is DioException &&
    e.response == null &&
    (e.type == DioExceptionType.connectionError ||
        e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.sendTimeout ||
        e.type == DioExceptionType.receiveTimeout ||
        e.type == DioExceptionType.unknown);

class Outbox {
  Outbox(this.db);
  final AppDatabase db;

  Future<List<Map<String, dynamic>>> _read(String key) async {
    final raw = await db.getMeta(key);
    if (raw == null || raw.isEmpty) return [];
    return (jsonDecode(raw) as List).cast<Map<String, dynamic>>();
  }

  Future<void> _write(String key, List<Map<String, dynamic>> v) => db.setMeta(key, jsonEncode(v));

  Future<List<Map<String, dynamic>>> pending() => _read(_kOutbox);
  Future<List<Map<String, dynamic>>> rejected() => _read(_kOutboxRejected);

  Future<void> enqueue(String type, Map<String, dynamic> payload, {required String orgSlug}) async {
    final ops = await pending();
    ops.add({
      'op_id': _uuid.v4(),
      'type': type,
      'payload': payload,
      'created_at': DateTime.now().toUtc().toIso8601String(),
      'org_slug': orgSlug,
    });
    await _write(_kOutbox, ops);
  }

  Future<void> dismissRejected(String opId) async {
    final r = await rejected();
    r.removeWhere((o) => o['op_id'] == opId);
    await _write(_kOutboxRejected, r);
  }

  /// Send what belongs to [orgSlug]. Returns how many are still waiting.
  Future<int> flush(ApiClient api, String orgSlug) async {
    final all = await pending();
    final mine = all.where((o) => o['org_slug'] == orgSlug).take(100).toList();
    if (mine.isEmpty) return all.length;
    try {
      final res = await api.dio.post('/sync/ops', data: {
        'ops': [
          for (final o in mine) {'op_id': o['op_id'], 'type': o['type'], 'payload': o['payload']},
        ],
      });
      final results = (res.data as List).cast<Map<String, dynamic>>();
      final done = results.map((r) => r['op_id']).toSet();
      final refused = {
        for (final r in results)
          if (r['status'] == 'rejected') r['op_id']: (r['detail'] ?? 'Rejected').toString(),
      };
      final newlyRejected = [
        for (final o in mine)
          if (refused.containsKey(o['op_id'])) {...o, 'detail': refused[o['op_id']]},
      ];
      final remaining = all.where((o) => !done.contains(o['op_id'])).toList();
      await _write(_kOutbox, remaining);
      if (newlyRejected.isNotEmpty) {
        await _write(_kOutboxRejected, [...await rejected(), ...newlyRejected]);
      }
      return remaining.length;
    } catch (_) {
      return all.length; // still offline or server busy: keep everything for next time
    }
  }
}
