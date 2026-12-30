import type { LayerEditor } from './layer-editor';
import type { Bench } from './protocol';
import type { Tool } from './scene';

const tips: Record<Tool, string> = {
  grab: 'Drag a corner or edge to fold',
  pull: 'Drag to lift · Scroll while dragging to adjust depth',
  brush: 'Click a flap to press it down · Drag to crease',
  pin: 'Click to pin a point · Click a lock to release',
  clamp: 'Click inside a panel to hold it',
  angle: 'Choose a crease · Scroll to turn · Shift for finer steps',
  pick: 'Select faces · Use Next to reach a hidden layer',
  align: 'Select two edges on one panel',
  through: 'Click two points or drag a line',
};

/** Material focus and selection are distinct when inspecting hidden layers. */
export type ToolSelection = Pick<LayerEditor, 'selection' | 'isSelected' | 'selected' | 'active'>;

/** Compute available actions independently of the document transport and DOM. */
export function toolState(
  tool: Tool,
  b: Pick<Bench, 'spread' | 'held' | 'ridge' | 'bonds' | 'hand'>,
  layers: ToolSelection,
  canLift = false,
) {
  const hand = b.hand;
  const held = !!b.held || !!hand;
  const hasFocus = !!layers.active;
  const count = layers.selected.length;
  const picking = tool === 'pick';
  const pinning = tool === 'pin' || tool === 'clamp';
  const guiding = tool === 'align' || tool === 'through';
  const turning = tool === 'angle';
  const locked = !turning && !held && (hasFocus || count > 0);
  const actions = locked && !guiding && !pinning && !b.spread;
  const merge = actions && picking;
  const context = turning || guiding || pinning || locked;
  let hint = tips[tool];
  if (hand) {
    hint =
      hand.lift < 1
        ? 'Lift the corner fully before spreading it'
        : hand.spread >= 1
          ? 'Press down to flatten the open fold'
          : 'Drag the tip to open the fold or use Spread';
  } else if (held) {
    if (b.ridge?.length && b.ridge.every((s) => s.pressed))
      hint = 'Crease complete · Let go to release';
    else
      hint = b.ridge?.length
        ? 'Brush near the dashed line · Lift and continue anywhere'
        : 'Brush near the bend · Lift and continue anywhere';
  } else if (picking && hasFocus) {
    if (!layers.isSelected)
      hint =
        count >= 8
          ? 'Select up to eight faces · Remove one from the list'
          : count > 1
            ? 'Add this layer to include it in the stack'
            : b.spread
              ? 'Add this layer to the selection'
              : 'Add this layer or press it on its own';
    else if (count > 1) hint = 'Merge faces or remove one from the list';
    else if (canLift) hint = 'Lift this corner or select another face';
    else
      hint =
        layers.selection.count > 1
          ? 'Click another face or use Next and Add'
          : 'Click another face to select it';
  } else if (tool === 'grab') {
    if (locked) hint = 'Drag the selected layer to lift it';
    else if (b.bonds?.length) hint = 'Drag a merged face to move the stack';
    else if (!b.spread) hint = '';
  } else if (tool === 'brush' && b.spread) hint = 'Bend the sheet before pressing a crease';
  return {
    hint,
    pinning,
    guiding,
    held,
    locked,
    context,
    merge,
    toggle: picking && locked && hasFocus && !layers.isSelected,
    canToggle: layers.isSelected || count < 8,
    canMerge: count >= 2 && count <= 8,
    lift: hand ? hand.lift < 1 && hand.spread === 0 : actions && picking && canLift && count <= 1,
    spread: !!hand && hand.spread < 1,
    canSpread: !!hand && hand.lift >= 1 && hand.spread < 1,
    lower: !!hand || actions,
    flatten: !turning && !held && !pinning && !guiding && !b.spread,
  };
}
