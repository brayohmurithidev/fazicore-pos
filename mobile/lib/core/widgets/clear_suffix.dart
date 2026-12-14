import 'package:flutter/material.dart';

/// An X that empties [controller] and tells the screen, shown only while there is text.
Widget clearSuffix(TextEditingController controller, {ValueChanged<String>? onChanged}) {
  return ValueListenableBuilder<TextEditingValue>(
    valueListenable: controller,
    builder: (_, v, __) => v.text.isEmpty
        ? const SizedBox.shrink()
        : IconButton(
            tooltip: 'Clear',
            icon: const Icon(Icons.clear),
            onPressed: () {
              controller.clear();
              onChanged?.call('');
            },
          ),
  );
}

/// A search box with a magnifier and an X to clear it, for screens that do not already keep a controller.
class ClearableSearch extends StatefulWidget {
  final String hint;
  final ValueChanged<String> onChanged;
  final bool autofocus;
  final double radius;
  const ClearableSearch({super.key, required this.hint, required this.onChanged, this.autofocus = false, this.radius = 4});

  @override
  State<ClearableSearch> createState() => _ClearableSearchState();
}

class _ClearableSearchState extends State<ClearableSearch> {
  final _c = TextEditingController();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: _c,
      autofocus: widget.autofocus,
      onChanged: widget.onChanged,
      decoration: InputDecoration(
        hintText: widget.hint,
        prefixIcon: const Icon(Icons.search),
        suffixIcon: clearSuffix(_c, onChanged: widget.onChanged),
        isDense: true,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(widget.radius)),
      ),
    );
  }
}
