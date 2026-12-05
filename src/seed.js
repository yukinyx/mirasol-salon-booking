// Sample data loaded the first time the app starts with an empty database.
const { nowPH, addDays, isSunday } = require('./schedule');

const commons = (file, width = 500) => `https://upload.wikimedia.org/wikipedia/commons/thumb/${file}/${width}px-${file.split('/').pop()}`;

const hairstyles = [
  {
    name: 'Hair Rebond', category: 'Others', price: 2500, duration: 3,
    description: 'Straightening treatment. Shoulder to mid-back length.',
    photo: commons('4/44/Hair_rebonding.jpg'),
    credit: 'SekhonSalonAcademy, CC BY-SA 4.0',
  },
];

// A "something else" choice: the customer describes the look in the notes or with a photo,
// and the barber gives the price at the salon.
const customStyle = {
  name: 'Others', category: 'Others', price: 0, duration: 1, custom: true,
  description: "Don't see your hairstyle? Pick this and describe it in the notes or upload a photo.",
  photo: '',
  credit: '',
};

// K-pop idol inspired looks. Photos are CC BY licensed from Wikimedia Commons, except Gehlee's (supplied by the owner).
// The salon is not affiliated with these artists; the photos only show the hairstyle.
const kpopStyles = [
  {
    name: 'Gehlee Bouncy Layered Curls', category: 'K-Pop', price: 1500, duration: 2, featured: true,
    description: 'Gehlee Dangca (UNIS) inspired. Shoulder-length layers, big soft curls, caramel-brown tone.',
    photo: '/img/gehlee-dangca.jpg',
    credit: '',
  },
  {
    name: 'Jungkook Long Fringe Cut', category: 'K-Pop', price: 350, duration: 1,
    description: 'Jungkook (BTS) inspired. Long, piecey bangs with a two-block cut.',
    photo: commons('f/f6/Jung_Kook_of_BTS%2C_February_12%2C_2026_%281%29.png'),
    credit: 'K-POPIT, CC BY 4.0',
  },
  {
    name: 'V Textured Wavy Fringe', category: 'K-Pop', price: 1500, duration: 2,
    description: 'V (BTS) inspired. Messy texture with soft waves. Includes a light perm.',
    photo: commons('d/d4/BTS%27s_V_20251004_04.jpg'),
    credit: 'TV10, CC BY 3.0',
  },
  {
    name: 'Jimin Soft Mullet', category: 'K-Pop', price: 400, duration: 1,
    description: 'Jimin (BTS) inspired. Full fringe with a longer back at the nape.',
    photo: 'https://upload.wikimedia.org/wikipedia/commons/3/33/Jimin_on_the_way_to_SBS_Radio%2C_31_March_2023_%282%29.jpg',
    credit: 'K-POPIT / TV10, CC BY 3.0',
  },
  {
    name: 'Nayeon Half-Up Layers', category: 'K-Pop', price: 650, duration: 1,
    description: 'Nayeon (TWICE) inspired. Long face-framing layers, styled half-up.',
    photo: commons('7/72/Nayeon_251120_1.jpg'),
    credit: 'TV10, CC BY 4.0',
  },
  {
    name: 'Tzuyu Sleek Long Straight', category: 'K-Pop', price: 2500, duration: 3,
    description: 'Tzuyu (TWICE) inspired. Glossy jet-black straightening, waist length.',
    photo: commons('1/19/Twice_in_Seattle_2026_-_TWICE._Tzuyu_%2855045325500%29_%28cropped%29.jpg'),
    credit: 'David Lee, CC BY 4.0',
  },
  {
    name: 'Sana Brown Soft Waves', category: 'K-Pop', price: 2200, duration: 3,
    description: 'Sana (TWICE) inspired. Warm brown color with loose, bouncy waves.',
    photo: commons('3/38/Sana_Minatozaki_in_April_2026.png'),
    credit: 'TV10, CC BY 4.0',
  },
  {
    name: 'Momo Wispy Bangs & Bun', category: 'K-Pop', price: 450, duration: 1,
    description: 'Momo (TWICE) inspired. See-through bangs cut plus a messy top bun.',
    photo: commons('0/08/TWICE_MOMO_April_2024.jpg'),
    credit: 'TV10, CC BY 3.0',
  },
];

// [hairstyle name, customer, mobile, stylist, day offset, time]
const bookings = [
  ['Jungkook Long Fringe Cut', 'Paolo Villanueva', '09171234567', 'Marco Dizon', 0, '10:00'],
  ['Hair Rebond', 'Kristine Aquino', '09281112233', 'Jen Mercado', 0, '13:00'],
  ['Gehlee Bouncy Layered Curls', 'Maricel Gonzales', '09195550142', 'Bea Santiago', 0, '15:00'],
  ['Jimin Soft Mullet', 'Jomar Pascual', '09062223344', 'Marco Dizon', 1, '09:00'],
  ['Nayeon Half-Up Layers', 'Andrea Lim', '09778889900', 'Bea Santiago', 1, '11:00'],
];

function workday(offset) {
  let date = addDays(nowPH().date, offset);
  while (isSunday(date)) date = addDays(date, 1);
  return date;
}

// Adds any K-pop looks or the "Others" choice that an older database doesn't have yet. Returns how many were added.
// Styles that staff renamed or deleted are not added back.
async function addMissingStyles({ seedNameUsed, addHairstyle }) {
  let added = 0;
  for (const h of [...kpopStyles, customStyle]) {
    if (!(await seedNameUsed(h.name))) {
      await addHairstyle(h);
      added++;
    }
  }
  return added;
}

module.exports = async function seed({ addHairstyle, createBooking }) {
  const saved = {};
  for (const h of [...kpopStyles, ...hairstyles, customStyle]) saved[h.name] = await addHairstyle(h);

  for (const [style, customer, mobile, stylist, offset, time] of bookings) {
    const h = saved[style];
    await createBooking({
      customer, mobile, stylist, time,
      date: workday(offset),
      hairstyleId: h.id,
      hairstyle: h.name,
      price: h.price,
      duration: h.duration,
      notes: '',
      photo: '',
    });
  }
};
module.exports.addMissingStyles = addMissingStyles;
