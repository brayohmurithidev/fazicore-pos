import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/features/sync/catalog_delta.dart';

CatalogDelta _delta(Map<String, dynamic> json) => CatalogDelta.fromJson(json);

bool _full(CatalogDelta d, {Set<int> parents = const {}, Set<int> children = const {}}) =>
    d.needsFullPull(variantParentIds: parents, variantChildIds: children);

void main() {
  test('parses cursor, products and deleted ids', () {
    final d = _delta({
      'cursor': 42,
      'full_resync': false,
      'products': [
        {'id': 1, 'name': 'Sugar'}
      ],
      'deleted_product_ids': [7, 8],
    });
    expect(d.cursor, 42);
    expect(d.products.single['name'], 'Sugar');
    expect(d.deletedIds, [7, 8]);
    expect(_full(d), isFalse);
  });

  test('server asking for a full resync always wins', () {
    expect(_full(_delta({'cursor': 1, 'full_resync': true})), isTrue);
  });

  test('a plain stock or price change is applied on its own', () {
    final d = _delta({
      'cursor': 5,
      'products': [
        {'id': 3, 'name': 'Rice', 'variant_count': 0, 'is_variant': false}
      ],
    });
    expect(_full(d), isFalse);
  });

  test('anything touching variants falls back to a full pull', () {
    expect(
        _full(_delta({
          'cursor': 5,
          'products': [
            {'id': 3, 'parent_product_id': 9}
          ]
        })),
        isTrue);
    expect(
        _full(_delta({
          'cursor': 5,
          'products': [
            {'id': 9, 'variant_count': 2}
          ]
        })),
        isTrue);
    expect(
        _full(_delta({
          'cursor': 5,
          'products': [
            {'id': 4}
          ]
        }), parents: {4}),
        isTrue);
    expect(_full(_delta({'cursor': 5, 'deleted_product_ids': [11]}), children: {11}), isTrue);
    expect(_full(_delta({'cursor': 5, 'deleted_product_ids': [12]}), parents: {12}), isTrue);
  });

  test('deleting an ordinary product is applied on its own', () {
    expect(_full(_delta({'cursor': 5, 'deleted_product_ids': [12]}), parents: {1}, children: {2}), isFalse);
  });

  test('tolerates a missing or sparse response', () {
    final d = _delta({});
    expect(d.cursor, 0);
    expect(d.products, isEmpty);
    expect(_full(d), isFalse);
  });
}
