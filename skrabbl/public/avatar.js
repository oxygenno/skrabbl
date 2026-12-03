// Original SVG avatars. An avatar is five numbers: [color, eyes, mouth, hat, glasses].
const AVATAR_PARTS = [['Color', 10], ['Eyes', 8], ['Mouth', 8], ['Hat', 8], ['Glasses', 6]];
const SKIN = ['#ff6b6b', '#ff9f43', '#ffd93d', '#6bcf63', '#3fd6d0', '#5b8cff', '#a66bff', '#ff85c8', '#f1c7a1', '#9b6a4a'];

const normalizeAvatar = list => AVATAR_PARTS.map(([, n], i) => Math.abs(parseInt(list?.[i], 10) || 0) % n);

function avatarSVG(avatar, size) {
  const [color, eyes, mouth, hat, glasses] = normalizeAvatar(avatar);
  const k = '#1b1230';
  const line = (d, w = 3) => `<path d="${d}" fill="none" stroke="${k}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const dot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${k}"/>`;
  const ball = x => `<circle cx="${x}" cy="48" r="8" fill="#fff" stroke="${k}" stroke-width="2.5"/>`;
  const EYES = [
    dot(37, 48, 4.5) + dot(63, 48, 4.5),
    ball(37) + ball(63) + dot(39, 49, 3.5) + dot(61, 49, 3.5),
    line('M31 50q6-9 12 0M57 50q6-9 12 0'),
    line('M31 48h12M57 48h12', 4),
    dot(37, 48, 5) + line('M57 49q6-7 12 0'),
    line('M31 43l12 6M69 43l-12 6') + dot(38, 53, 3.5) + dot(62, 53, 3.5),
    line('M32 43l10 10M42 43L32 53M58 43l10 10M68 43L58 53'),
    `<circle cx="50" cy="47" r="12" fill="#fff" stroke="${k}" stroke-width="2.5"/>` + dot(50, 48, 5),
  ];
  const MOUTHS = [
    line('M37 66q13 13 26 0'),
    `<path d="M35 64h30q-2 17-15 17T35 64z" fill="${k}"/>`,
    line('M38 74q12-12 24 0'),
    `<ellipse cx="50" cy="70" rx="6" ry="8" fill="${k}"/>`,
    line('M39 70h22'),
    `<rect x="35" y="63" width="30" height="12" rx="4" fill="#fff" stroke="${k}" stroke-width="2.5"/>` + line('M45 63v12M55 63v12', 2),
    `<path d="M45 69v7a6 6 0 0012 0v-7" fill="#ff5c8a" stroke="${k}" stroke-width="2.5"/>` + line('M36 66q14 8 28 0'),
    line('M36 70q7-8 14 0t14 0'),
  ];
  const shape = (d, fill) => `<path d="${d}" fill="${fill}" stroke="${k}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const HATS = [
    '',
    shape('M28 28V6l12 11L50 2l10 15L72 6v22z', '#ffd23f'),
    shape('M27 29q2-24 23-24t23 24z', '#e8453c') + shape('M62 23h30q-2 8-18 7H62z', '#b92f28'),
    shape('M34 25V1h32v24z', '#2d2a3a') + shape('M22 23h56v7H22z', '#2d2a3a') + shape('M34 16h32v7H34z', '#e8453c'),
    shape('M32 28L50 0l18 28z', '#a66bff') + `<circle cx="50" cy="3" r="4" fill="#ffd23f"/>`,
    shape('M25 32q0-27 25-27t25 27z', '#2f9e8f') + shape('M23 27h54v9H23z', '#1f7468'),
    shape('M50 20L30 9v22zM50 20l20-11v22z', '#ff5c8a') + shape('M45 15h10v10H45z', '#d93a6a'),
    `<ellipse cx="50" cy="9" rx="24" ry="6" fill="none" stroke="#ffe066" stroke-width="5"/>`,
  ];
  const frame = 'fill="#ffffff33" stroke="#1b1230" stroke-width="3"';
  const GLASSES = [
    '',
    `<circle cx="37" cy="48" r="11" ${frame}/><circle cx="63" cy="48" r="11" ${frame}/>` + line('M48 47h4'),
    `<rect x="26" y="39" width="21" height="18" rx="3" ${frame}/><rect x="53" y="39" width="21" height="18" rx="3" ${frame}/>` + line('M47 46h6'),
    shape('M24 40h24q0 17-12 17T24 40zM52 40h24q0 17-12 17T52 40z', k) + line('M48 42h4'),
    `<circle cx="63" cy="48" r="12" ${frame}/>` + line('M74 54q6 10 2 24', 2),
    shape('M37 35l4 8 9 1-7 6 2 10-8-5-8 5 2-10-7-6 9-1zM63 35l4 8 9 1-7 6 2 10-8-5-8 5 2-10-7-6 9-1z', '#ff5c8a88'),
  ];
  return `<svg class="avatar" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">` +
    shape('M18 96V54a32 34 0 0164 0v42q-32 6-64 0z', SKIN[color]) +
    EYES[eyes] + MOUTHS[mouth] + GLASSES[glasses] + HATS[hat] + '</svg>';
}
