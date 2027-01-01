import { MAX_FINGERS } from './hand-plan';
import type { LayerEditor } from './layer-editor';
import type { Bench } from './protocol';
import type { Tool } from './scene';

const tips: Record<Tool, string> = {
  fold: 'Choose two points on the fold line',
  grab: 'Drag a corner or edge to fold',
  hold: 'Click or drag to hold · Alt + scroll to choose a layer',
  refine: 'Drag to refine the mesh · Press M to finish',
  pull: 'Drag to lift · Scroll while dragging to adjust depth',
  brush: 'Click a flap to press it down · Drag to crease',
  pin: 'Click to pin or release · Alt + scroll to pick a layer',
  clamp: 'Click inside a panel to hold it',
  angle: 'Choose a crease · Scroll to turn · Shift for finer steps',
  pick: 'Select faces · Use Next to reach a hidden layer',
  align: 'Select two edges on one panel',
  through: 'Click two points or drag a line',
};

/** Material focus and selection are distinct when inspecting hidden layers. */
export type ToolSelection = Pick<
  LayerEditor,
  'selection' | 'isSelected' | 'selected' | 'active' | 'merged' | 'joined' | 'spot'
> &
  Partial<Pick<LayerEditor, 'release'>>;

/** Material grips that restrict tool changes while a hand is active. */
export type Hands = Pick<Bench, 'held' | 'hand' | 'grips'>;

function pinTool(tool: Tool) {
  return tool === 'pin' || tool === 'clamp';
}

/** Keep shortcuts and buttons in sync while points are being held. */
export function toolAllowed(tool: Tool, b: Hands) {
  if (b.held) return tool === 'brush';
  if (b.grips?.length)
    return (
      tool === 'hold' || tool === 'pick' || tool === 'brush' || tool === 'refine' || pinTool(tool)
    );
  if (b.hand) return tool === 'hold' || tool === 'grab' || tool === 'brush';
  return true;
}

/** Compute available actions independently of the document transport and DOM. */
export function toolState(
  tool: Tool,
  b: Pick<Bench, 'spread' | 'held' | 'ridge' | 'bonds' | 'hand' | 'grips'>,
  layers: ToolSelection,
  canLift = false,
) {
  const hand = b.hand;
  const grips = b.grips?.length ?? 0;
  const held = !!b.held || !!hand || grips > 0;
  const painting = tool === 'refine';
  const hasFocus = !!layers.active;
  const count = layers.selected.length;
  const picking = tool === 'pick';
  const folding = tool === 'fold';
  const pinning = pinTool(tool);
  const guiding = tool === 'align' || tool === 'through';
  const turning = tool === 'angle';
  // Point joins never move a held sheet. Full-face operations still need free hands.
  const spot = picking && !b.held && !hand ? layers.spot : undefined;
  const site = spot?.op === 'split';
  const locked = !turning && !painting && !b.held && !hand && (hasFocus || count > 0 || site);
  const actions = !folding && locked && !held && !guiding && !pinning && !b.spread && !site;
  const split = actions && picking && layers.isSelected ? layers.merged : undefined;
  const merge = actions && picking && count > 1 && !layers.joined;
  const context = tool === 'hold' || folding || painting || turning || guiding || pinning || locked;
  let hint = tips[tool];
  if (site)
    hint =
      (layers.release?.total ?? 0) > 1
        ? 'Click again to switch joins'
        : (layers.release?.count ?? 0) > 2
          ? 'Choose a gap in the original layer order'
          : 'Split here releases only the marked connection';
  else if (spot)
    hint =
      count > 1
        ? 'Merge here joins the selected layers at this point'
        : 'Join touching layers here · Use Next and Add to choose fewer';
  else if (picking && !hasFocus && b.bonds?.some((bond) => bond.spot))
    hint = 'Click a teal marker to split here or select a face';
  else if (grips && painting) hint = 'Paint to refine while holding · Press M to return to Hold';
  else if (grips && pinning) hint = 'Click a lock to release it · H to return to Hold';
  else if (grips) {
    hint = picking
      ? 'Select the layer you want to hold'
      : tool === 'brush'
        ? 'Brush a flap down without releasing your grip'
        : grips < MAX_FINGERS && !hasFocus
          ? 'Alt + scroll to choose a layer · Click a finger to release'
          : 'Drag a finger to adjust it · Click to release';
  } else if (hand && tool === 'hold') {
    hint = 'Drag the lifted point or hold a second point';
  } else if (hand) {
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
    else if (split)
      hint = `${split.count} merged faces · Split this face or use Grab to move the stack`;
    else if (count > 1) hint = 'Merge faces or remove one from the list';
    else if (canLift) hint = 'Lift this corner or select another face';
    else
      hint =
        layers.selection.count > 1
          ? 'Click another face or use Next and Add'
          : 'Click another face to select it';
  } else if (tool === 'grab') {
    if (locked) hint = 'Drag the selected layer to lift it';
    else if (b.bonds?.some((bond) => bond.spot))
      hint = 'Choose Layer and click a teal marker to release it';
    else if (b.bonds?.length) hint = 'Drag a merged face to move the stack';
    else if (!b.spread) hint = '';
  } else if (tool === 'brush' && b.spread) hint = 'Bend the sheet before pressing a crease';
  if (tool === 'hold' && grips < MAX_FINGERS && !b.hand && hasFocus)
    hint = 'Click or drag on the selected layer';
  return {
    hint,
    pinning,
    guiding,
    held,
    locked,
    context,
    merge,
    split,
    spot,
    grips,
    painting,
    toggle: (picking || folding) && locked && hasFocus && !layers.isSelected,
    canToggle: layers.isSelected || count < 8,
    canMerge: merge && count <= 8,
    lift: hand
      ? hand.lift < 1 && hand.spread === 0
      : actions && picking && !split && canLift && count <= 1,
    spread: !!hand && hand.spread < 1,
    canSpread: !!hand && hand.lift >= 1 && hand.spread < 1,
    lower: (grips >= 1 && !picking) || !!hand || actions,
    flatten:
      tool !== 'hold' &&
      !folding &&
      !painting &&
      !split &&
      !site &&
      !turning &&
      !held &&
      !pinning &&
      !guiding &&
      !b.spread,
  };
}
