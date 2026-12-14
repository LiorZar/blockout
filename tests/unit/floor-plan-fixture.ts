// Fork addition (2026): a floor plan shared by the converter tests; see MODIFICATIONS.md.

const cam = (label: string, o: Record<string, unknown>): Record<string, unknown> => ({
  type: 'camera', label, w: 0.5, d: 0.5, lens: 35, sensor: 'super35', aspect: '16:9', height: 1.6, tilt: 0, move: 'static', color: '#f0b44c', words: label + ' words.', ...o
})

/** An 8 × 6 m room: a door and a window, a table and a chair, Mara walking, and three cameras. */
export const A = {
  floorplan: 'Test room (drawn by Lior)',
  version: 2,
  wallHeight: 3,
  walls: [
    { x1: -4, z1: -3, x2: 4, z2: -3, t: 0.3 },
    { x1: 4, z1: -3, x2: 4, z2: 3, t: 0.3 },
    { x1: 4, z1: 3, x2: -4, z2: 3, t: 0.3 },
    { x1: -4, z1: 3, x2: -4, z2: -3, t: 0.3, locked: true }
  ],
  items: [
    { type: 'door', label: 'Door', x: 0, z: 3, w: 1.1, d: 0.3, rot: 0, wall: 2 },
    { type: 'window', label: 'Window', x: 1.5, z: -3, w: 1.2, d: 0.3, rot: 0, wall: 0 },
    { type: 'table', label: 'Table', x: 0, z: -1.5, w: 1.2, d: 0.8, rot: 0, h: 0.75 },
    { type: 'chair', label: 'Chair', x: 0.8, z: -1.5, w: 0.45, d: 0.45, rot: 270, h: 0.9 },
    { type: 'person', label: 'Mara', x: -1, z: 0, w: 0.5, d: 0.5, rot: 0, color: '#e58aa8', path: [[-1, -2], [1, -2, 90]] },
    cam('Cam A', { x: 0, z: 2, rot: 0, lens: 50, tilt: -5, aimAt: 'Mara', aimPoint: [-1, 0] }),
    cam('Cam B', { x: 3, z: 1, rot: 0, move: 'dolly-in', moveDist: 1.2 }),
    cam('Cam C', { x: -3, z: -2, rot: 135, move: 'arc-left', moveDeg: 45, aimAt: 'Mara', aimPoint: [-1, 0] })
  ],
  dims: [{ x1: -4, z1: -3, x2: 4, z2: -3 }],
  axis: { x1: -1, z1: 0, x2: 1, z2: 0, between: ['Mara', null], side: 1 },
  notes: [{ text: 'Entrance', x: 0, z: 2.6 }],
  strokes: []
}
