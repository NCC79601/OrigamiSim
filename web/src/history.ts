import type { FoldDocument, Op } from './protocol';

/** The last whole-sheet turn sets the working view until the sheet
 * returns to the table. Ordinary edits and the redo suffix cannot move it. */
export function standingSheet(doc: FoldDocument) {
  for (let i = doc.cursor - 1; i >= 0; i--) {
    const edit = doc.ops[i];
    if (edit?.op === 'bench' || edit?.op === 'unfold' || edit?.op === 'flip') return false;
    if (edit?.op === 'turn' && edit.scope === 'sheet')
      return Math.abs(Math.abs(edit.angle) - Math.PI) > 1e-10;
  }
  return false;
}

/** Use stack sampling only during a pickup made under a temporary palm. */
export function supportedPickup(doc?: FoldDocument) {
  if (!doc) return false;
  for (let i = doc.cursor - 1; i >= 0; --i) {
    const action = doc.ops[i]?.op;
    if (action === 'palm') return true;
    if (action !== 'hold' && action !== 'anchor' && action !== 'unpin') break;
  }
  return false;
}

/** Continue the same pressure solve after the pins of a stack move are removed. */
export function supportedPress(doc?: FoldDocument) {
  if (!doc) return false;
  let i = doc.cursor - 1;
  if (doc.ops[i]?.op === 'unpin') --i;
  const move = doc.ops[i];
  return move?.op === 'move' && !!move.packet;
}

/** Describe user actions independently of the selected view. */
export function stepName(op: Op): string {
  switch (op.op) {
    case 'turn': {
      const kind =
        op.scope === 'sheet'
          ? 'Turn sheet'
          : op.inside
            ? 'Fold inside'
            : op.scope === 'stack'
              ? 'Fold stack'
              : 'Fold flap';
      return `${kind} · ${Math.round((op.angle * 180) / Math.PI)}°${op.match ? ' · Match' : ''}`;
    }
    case 'bench':
      return op.paper === 'square' ? 'Square sheet' : 'A4 sheet';
    case 'resume':
      return 'Resume pressing';
    case 'unpin':
      return op.raised ? 'Release raised pins' : 'Release all pins';
    case 'anchor':
      return op.panel ? 'Toggle clamp' : 'Toggle pin';
    case 'fan':
      return 'Refine through layers';
    case 'span':
      return 'Refine between pins';
    case 'carry':
      return op.height ? 'Raise sheet' : 'Set on table';
    case 'subdivide':
      return 'Refine along line';
    case 'pinch':
      return 'Pinch layers';
    case 'seat':
      return 'Lower and press';
    case 'move':
      return op.path[0]?.length === 1 ? 'Move finger' : 'Move fingers together';
    case 'squeeze':
      return 'Squeeze bend';
    case 'iron':
      return op.keep ? 'Press and hold' : 'Press stack';
    case 'dab':
      return 'Press locally';
    case 'hold':
      return 'Hold paper';
    case 'letgo':
      return op.at ? 'Release hand' : 'Release hands';
    case 'pull':
      return op.others?.length ? `Pull ${op.others.length + 1} layers` : 'Lift paper';
    case 'lift':
      return 'Lift flap';
    case 'spread':
      return 'Open layers';
    case 'refine':
      return op.path ? 'Refine with brush' : 'Refine mesh';
    case 'merge':
      if ('spot' in op) return `Merge here · ${op.points.length} layers`;
      return 'points' in op ? `Merge ${op.points.length} faces` : 'Merge two faces';
    case 'split':
      if ('spot' in op) return 'Split here';
      return 'points' in op ? (op.group ? 'Split stack' : 'Detach face') : 'Split faces';
    case 'angle':
      return `Crease angle · ${Math.round((180 * op.angle) / Math.PI)}°`;
    case 'lower':
      return op.points.length > 1 ? `Press down ${op.points.length} layers` : 'Press down layer';
    case 'point':
      return 'Bring points together';
    case 'palm':
      return 'Support stack';
    case 'reopen':
      return 'Open last fold';
    case 'flip':
      return 'Turn over';
    case 'unfold':
      return 'Unfold';
    case 'edge':
      return op.progress === 1 ? 'Align edges' : 'Hold edge';
    case 'sweep':
      return 'Press bend';
    case 'settle':
      return 'Let go';
    case 'press':
      return 'Compress sheet';
    case 'score':
    case 'mark':
      return op.kind === 'valley' ? 'Valley guide' : 'Mountain guide';
  }
}
