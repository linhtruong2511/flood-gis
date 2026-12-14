export type FclassCategory = 'road' | 'building' | 'poi' | 'water';

const COMMON_FCLASS_LABELS: Record<string, string> = {
  unknown: 'Không rõ',
};

export const ROAD_FCLASS_LABELS: Record<string, string> = {
  motorway: 'Đường cao tốc',
  motorway_link: 'Đường dẫn cao tốc',
  trunk: 'Quốc lộ / trục chính',
  trunk_link: 'Đường dẫn trục chính',
  primary: 'Đường chính',
  primary_link: 'Đường nối đường chính',
  secondary: 'Đường liên khu vực',
  secondary_link: 'Đường nối liên khu vực',
  tertiary: 'Đường nhánh chính',
  tertiary_link: 'Đường nối nhánh chính',
  residential: 'Đường khu dân cư',
  living_street: 'Đường dân sinh / ưu tiên đi bộ',
  unclassified: 'Đường cấp thấp',
  service: 'Đường nội bộ / dịch vụ',
  pedestrian: 'Phố đi bộ',
  busway: 'Làn xe buýt riêng',
  cycleway: 'Đường xe đạp',
  footway: 'Lối đi bộ / vỉa hè',
  path: 'Đường mòn / lối nhỏ',
  steps: 'Cầu thang / bậc thang',
  bridleway: 'Đường mòn cưỡi ngựa',
  track: 'Đường đất / đường nông thôn',
  track_grade1: 'Đường đất cấp 1 (mặt cứng)',
  track_grade2: 'Đường đất cấp 2 (đá dăm)',
  track_grade3: 'Đường đất cấp 3 (đất nén)',
  track_grade4: 'Đường đất cấp 4 (đất mềm)',
  track_grade5: 'Đường đất cấp 5 (khó đi)',
  raceway: 'Đường đua',
  road: 'Đường chưa phân loại',
};

export const BUILDING_FCLASS_LABELS: Record<string, string> = {
  building: 'Công trình',
  yes: 'Công trình',
  no: 'Không phải công trình',
  bui: 'Công trình',
  house: 'Nhà ở',
  apartments: 'Chung cư / căn hộ',
  detached: 'Nhà biệt lập',
  semidetached_house: 'Nhà song lập',
  terrace: 'Nhà liền kề',
  bungalow: 'Nhà trệt / bungalow',
  dormitory: 'Ký túc xá',
  residential: 'Nhà ở dân cư',
  houseboat: 'Nhà nổi',
  guest_house: 'Nhà khách',
  hotel: 'Khách sạn',
  commercial: 'Công trình thương mại',
  com: 'Công trình thương mại',
  retail: 'Cửa hàng bán lẻ',
  mall: 'Trung tâm thương mại',
  marketplace: 'Chợ / khu giao thương',
  mixed_use: 'Công trình hỗn hợp',
  office: 'Tòa nhà văn phòng',
  industrial: 'Công trình công nghiệp',
  factory: 'Nhà máy / xí nghiệp',
  warehouse: 'Kho bãi / nhà kho',
  hangar: 'Nhà xưởng / nhà chứa máy bay',
  farm_auxiliary: 'Công trình phụ trợ nông nghiệp',
  greenhouse: 'Nhà kính',
  stable: 'Chuồng trại',
  outbuilding: 'Công trình phụ',
  shed: 'Nhà kho nhỏ / lán',
  garage: 'Nhà để xe',
  garages: 'Khu nhà để xe',
  carport: 'Mái che ô tô',
  parking: 'Nhà xe / bãi đỗ xe',
  roof: 'Mái che',
  pavilion: 'Nhà chòi / đình nghỉ',
  gatehouse: 'Nhà cổng',
  guardhouse: 'Chốt bảo vệ',
  kiosk: 'Ki-ốt',
  service: 'Công trình kỹ thuật / dịch vụ',
  electricity: 'Công trình điện / trạm điện',
  petro: 'Cửa hàng xăng dầu',
  storage_tank: 'Bồn chứa',
  tank: 'Bể chứa',
  tower: 'Tháp',
  bridge: 'Cầu / kết cấu cầu',
  corridor: 'Hành lang',
  stairs: 'Cầu thang',
  construction: 'Công trình đang xây dựng',
  ruins: 'Phế tích / công trình đổ nát',
  school: 'Trường học',
  kindergarten: 'Trường mầm non',
  college: 'Trường cao đẳng',
  university: 'Trường đại học',
  hospital: 'Bệnh viện',
  clinic: 'Phòng khám',
  phc_complex: 'Tổ hợp y tế / dân sinh',
  government: 'Cơ quan nhà nước',
  government_office: 'Trụ sở cơ quan nhà nước',
  civic: 'Công trình công cộng / hành chính',
  public: 'Công trình công cộng',
  police: 'Trụ sở công an',
  fire_station: 'Trạm cứu hỏa',
  train_station: 'Nhà ga tàu hỏa',
  transportation: 'Công trình giao thông',
  church: 'Nhà thờ',
  mosque: 'Thánh đường Hồi giáo',
  temple: 'Đền / miếu',
  pagoda: 'Chùa',
  shrine: 'Miếu / điện thờ',
  religious: 'Công trình tôn giáo',
  museum: 'Bảo tàng',
  cultural_center: 'Trung tâm văn hóa',
  monument: 'Đài tưởng niệm / tượng đài',
  manor: 'Dinh thự / biệt phủ',
  stadium: 'Sân vận động',
  sports_hall: 'Nhà thi đấu thể thao',
  sports_centre: 'Trung tâm thể thao',
  gymnasium: 'Nhà tập thể thao',
  grandstand: 'Khán đài',
};

export const POI_FCLASS_LABELS: Record<string, string> = {
  // Y tế & Khẩn cấp
  hospital: 'Bệnh viện',
  clinic: 'Phòng khám',
  doctors: 'Phòng mạch / bác sĩ',
  dentist: 'Nha khoa',
  pharmacy: 'Nhà thuốc',
  veterinary: 'Thú y',
  fire_station: 'Trạm cứu hỏa',
  police: 'Đồn công an',
  shelter: 'Nơi trú ẩn / nhà chờ',

  // Giáo dục
  kindergarten: 'Trường mầm non',
  school: 'Trường học',
  college: 'Trường cao đẳng',
  university: 'Trường đại học',
  library: 'Thư viện',

  // Hành chính & Công cộng
  town_hall: 'Ủy ban / trụ sở hành chính',
  townhall: 'Ủy ban / trụ sở hành chính',
  public_building: 'Công trình công cộng',
  government: 'Cơ quan nhà nước',
  courthouse: 'Tòa án',
  embassy: 'Đại sứ quán',
  consulate: 'Lãnh sự quán',
  community_centre: 'Nhà văn hóa / sinh hoạt cộng đồng',
  post_office: 'Bưu điện',
  post_box: 'Hòm thư',
  prison: 'Trại giam',
  toilet: 'Nhà vệ sinh công cộng',
  drinking_water: 'Điểm nước uống công cộng',
  telephone: 'Điện thoại công cộng',
  bench: 'Ghế đá công cộng',
  waste_basket: 'Thùng rác',
  recycling: 'Điểm tái chế',
  recycling_glass: 'Điểm tái chế thủy tinh',
  camera_surveillance: 'Camera giám sát',
  vending_machine: 'Máy bán hàng tự động',

  // Hạ tầng kỹ thuật
  water_works: 'Nhà máy nước',
  water_tower: 'Tháp nước',
  water_well: 'Giếng nước',
  water_mill: 'Cối xay nước',
  wastewater_plant: 'Nhà máy xử lý nước thải',
  power_station: 'Nhà máy điện',
  substation: 'Trạm biến áp',
  comms_tower: 'Tháp viễn thông',
  tower: 'Tháp',
  observation_tower: 'Đài quan sát',

  // Tài chính & Dịch vụ
  bank: 'Ngân hàng',
  atm: 'Cây ATM',
  laundry: 'Tiệm giặt là',
  hairdresser: 'Tiệm cắt tóc',
  beauty_shop: 'Thẩm mỹ viện / làm đẹp',
  travel_agent: 'Đại lý du lịch',
  car_rental: 'Thuê xe ô tô',
  car_wash: 'Rửa xe',
  car_dealership: 'Đại lý ô tô',
  bicycle_rental: 'Thuê xe đạp',

  // Thương mại & Mua sắm
  supermarket: 'Siêu thị',
  mall: 'Trung tâm thương mại',
  department_store: 'Cửa hàng bách hóa',
  marketplace: 'Chợ',
  convenience: 'Cửa hàng tiện lợi',
  general: 'Cửa hàng tổng hợp',
  kiosk: 'Ki-ốt',
  bakery: 'Tiệm bánh',
  butcher: 'Cửa hàng thịt',
  greengrocer: 'Cửa hàng rau quả',
  beverages: 'Cửa hàng đồ uống',
  chemist: 'Cửa hàng hóa mỹ phẩm / dược',
  clothes: 'Cửa hàng quần áo',
  shoe_shop: 'Cửa hàng giày dép',
  jeweller: 'Tiệm vàng bạc đá quý',
  optician: 'Cửa hàng kính mắt',
  bookshop: 'Hiệu sách',
  stationery: 'Văn phòng phẩm',
  newsagent: 'Sạp báo',
  gift_shop: 'Cửa hàng quà tặng',
  florist: 'Cửa hàng hoa',
  toy_shop: 'Cửa hàng đồ chơi',
  furniture_shop: 'Cửa hàng nội thất',
  doityourself: 'Cửa hàng vật liệu / sửa chữa',
  garden_centre: 'Trung tâm cây cảnh',
  computer_shop: 'Cửa hàng máy tính',
  mobile_phone_shop: 'Cửa hàng điện thoại',
  video_shop: 'Cửa hàng băng đĩa',
  bicycle_shop: 'Cửa hàng xe đạp',
  sports_shop: 'Cửa hàng đồ thể thao',
  outdoor_shop: 'Cửa hàng đồ dã ngoại',

  // Ẩm thực & Giải trí
  restaurant: 'Nhà hàng',
  cafe: 'Quán cà phê',
  fast_food: 'Đồ ăn nhanh',
  food_court: 'Khu ẩm thực',
  bar: 'Quán bar',
  pub: 'Quán rượu / pub',
  biergarten: 'Vườn bia',
  nightclub: 'Câu lạc bộ đêm',
  cinema: 'Rạp chiếu phim',
  theatre: 'Nhà hát',
  arts_centre: 'Trung tâm nghệ thuật',

  // Lưu trú, Du lịch & Di tích
  hotel: 'Khách sạn',
  motel: 'Nhà nghỉ',
  guesthouse: 'Nhà khách',
  hostel: 'Nhà trọ / hostel',
  chalet: 'Nhà gỗ nghỉ dưỡng',
  camp_site: 'Khu cắm trại',
  caravan_site: 'Bãi xe cắm trại',
  picnic_site: 'Điểm dã ngoại',
  wilderness_hut: 'Lán nghỉ trong rừng',
  hunting_stand: 'Chòi quan sát',
  attraction: 'Điểm tham quan',
  tourist_info: 'Thông tin du lịch',
  viewpoint: 'Điểm ngắm cảnh',
  museum: 'Bảo tàng',
  zoo: 'Sở thú / vườn bách thú',
  castle: 'Thành cổ / lâu đài',
  archaeological: 'Di tích khảo cổ',
  ruins: 'Phế tích',
  monument: 'Tượng đài / đài tưởng niệm',
  memorial: 'Đài tưởng niệm / bia ghi công',
  artwork: 'Tác phẩm nghệ thuật',
  fountain: 'Đài phun nước',
  wayside_shrine: 'Miếu thờ ven đường',
  graveyard: 'Nghĩa trang',

  // Thể thao & Công viên
  park: 'Công viên',
  playground: 'Sân chơi trẻ em',
  pitch: 'Sân thể thao',
  sports_centre: 'Trung tâm thể thao',
  sports_hall: 'Nhà thi đấu thể thao',
  stadium: 'Sân vận động',
  swimming_pool: 'Bể bơi',
  fitness_centre: 'Phòng tập thể hình',
  golf_course: 'Sân golf',
  track: 'Đường chạy / sân điền kinh',
};

export const WATER_FCLASS_LABELS: Record<string, string> = {
  water: 'Mặt nước',
  riverbank: 'Bãi sông / lòng sông',
  reservoir: 'Hồ chứa nước',
  wetland: 'Đất ngập nước',
  wetland_fen: 'Đầm lầy kiềm',
  wetland_marsh: 'Đầm lầy cỏ',
  wetland_swamp: 'Đầm lầy cây gỗ',
  wetland_wet_meadow: 'Đồng cỏ ngập nước',
};

const CATEGORY_MAPS: Record<FclassCategory, Record<string, string>> = {
  road: ROAD_FCLASS_LABELS,
  building: BUILDING_FCLASS_LABELS,
  poi: POI_FCLASS_LABELS,
  water: WATER_FCLASS_LABELS,
};

const FALLBACK_SEARCH_ORDER: ReadonlyArray<Record<string, string>> = [
  ROAD_FCLASS_LABELS,
  POI_FCLASS_LABELS,
  BUILDING_FCLASS_LABELS,
  WATER_FCLASS_LABELS,
];

/**
 * Tra cứu nhãn tiếng Việt cho mã phân loại OSM (fclass hoặc building type) theo ngữ cảnh lớp dữ liệu.
 */
export function lookupFclassVietnamese(
  rawCode: string,
  category?: FclassCategory
): string | null {
  const key = rawCode.trim().toLowerCase();
  if (!key) return null;

  if (key in COMMON_FCLASS_LABELS) {
    return COMMON_FCLASS_LABELS[key];
  }

  if (category) {
    const matched = CATEGORY_MAPS[category][key];
    if (matched) return matched;
  }

  for (const map of FALLBACK_SEARCH_ORDER) {
    if (key in map) {
      return map[key];
    }
  }

  return null;
}

/**
 * Chọn mã phân loại phù hợp nhất cho công trình: ưu tiên `type` chi tiết (trừ 'yes' chung chung),
 * sau đó fallback sang `fclass`.
 */
export function resolveBuildingClassKey(
  fclass: string | null | undefined,
  buildingType?: string | null | undefined
): string | null {
  const normalizedType = buildingType?.trim();
  if (normalizedType && normalizedType.toLowerCase() !== 'yes') {
    return normalizedType;
  }
  const normalizedFclass = fclass?.trim();
  return normalizedFclass || normalizedType || null;
}
