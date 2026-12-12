import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/core/db/app_database.dart';
import 'package:fazipos_mobile/features/sync/outbox.dart';

void main() {
  late AppDatabase db;
  setUp(() => db = AppDatabase.forTesting(NativeDatabase.memory()));
  tearDown(() => db.close());

  test('enqueue keeps ops in order with unique ids', () async {
    final box = Outbox(db);
    await box.enqueue('stock.adjust', {'product_id': 1, 'qty_change': 2}, orgSlug: 'a');
    await box.enqueue('stock.adjust', {'product_id': 2, 'qty_change': -1}, orgSlug: 'a');
    final p = await box.pending();
    expect(p.length, 2);
    expect(p[0]['op_id'], isNot(p[1]['op_id']));
    expect(p[1]['payload']['product_id'], 2);
  });

  test('dismissRejected removes only that op', () async {
    final box = Outbox(db);
    await db.setMeta('outbox_rejected_v1', '[{"op_id":"x"},{"op_id":"y"}]');
    await box.dismissRejected('x');
    expect((await box.rejected()).map((o) => o['op_id']), ['y']);
  });
}
