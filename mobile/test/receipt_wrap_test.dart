import 'package:fazipos_mobile/features/printing/receipt.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('shop name wraps between words, not mid-word', () {
    expect(wrapWords('Omondi Enterprise', 16), ['Omondi', 'Enterprise']);
    expect(wrapWords('Mama Pima Shop', 16), ['Mama Pima Shop']);
    expect(wrapWords('Fazistore POS', 16), ['Fazistore POS']);
  });
  test('a word longer than the line is cut', () {
    expect(wrapWords('Supercalifragilistic', 16), ['Supercalifragili', 'stic']);
  });
}
