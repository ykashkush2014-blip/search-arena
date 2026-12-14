// Real city names, country by country.
//
// The map is real, so the towns on it should be too: build in Turkey and the
// town is Ankara, İstanbul, İzmir…; build in Germany and it is Berlin, München,
// Hamburg… A country list can run out — Turkey has cities to spare, but a
// player who paints the whole country with towns will exhaust the short lists
// (small islands). When that happens the list is reused: the game never writes
// "Ankara 2".
//
// Two spellings are stored per country: the names as the country itself writes
// them (`ar` side is the Arabic game's, `en` the English one). Keys are the
// names in world.json — the same table the map uses.
import { getLang } from "./i18n.js";

// [English name, Arabic name] — in the order a player would meet them: capital
// first, then the big cities, then the historic ones.
export const CITIES = {
  Turkey: [
    ["Istanbul", "إسطنبول"], ["Ankara", "أنقرة"], ["Izmir", "إزمير"], ["Bursa", "بورصة"],
    ["Antalya", "أنطاليا"], ["Adana", "أضنة"], ["Konya", "قونية"], ["Gaziantep", "غازي عنتاب"],
    ["Kayseri", "قَيصري"], ["Mersin", "مرسين"], ["Diyarbakir", "ديار بكر"], ["Trabzon", "طرابزون"],
    ["Erzurum", "أرزروم"], ["Samsun", "سامسون"], ["Sanliurfa", "شانلي أورفة"], ["Van", "وان"],
    ["Malatya", "ملطية"], ["Denizli", "دنيزلي"], ["Eskisehir", "إسكي شهير"], ["Sivas", "سيواس"],
  ],
  Germany: [
    ["Berlin", "برلين"], ["Munich", "ميونخ"], ["Hamburg", "هامبورغ"], ["Cologne", "كولونيا"],
    ["Frankfurt", "فرانكفورت"], ["Stuttgart", "شتوتغارت"], ["Düsseldorf", "دوسلدورف"], ["Leipzig", "لايبزيغ"],
    ["Dresden", "دريسدن"], ["Bremen", "بريمن"], ["Hanover", "هانوفر"], ["Nuremberg", "نورمبرغ"],
    ["Essen", "إيسن"], ["Bonn", "بون"], ["Münster", "مونستر"], ["Heidelberg", "هايدلبرغ"],
  ],
  France: [
    ["Paris", "باريس"], ["Marseille", "مرسيليا"], ["Lyon", "ليون"], ["Toulouse", "تولوز"],
    ["Nice", "نيس"], ["Nantes", "نانت"], ["Strasbourg", "ستراسبورغ"], ["Bordeaux", "بوردو"],
    ["Lille", "ليل"], ["Rennes", "رين"], ["Reims", "رانس"], ["Toulon", "تولون"],
    ["Grenoble", "غرونوبل"], ["Dijon", "ديجون"], ["Avignon", "أفينيون"], ["Montpellier", "مونبلييه"],
  ],
  Italy: [
    ["Rome", "روما"], ["Milan", "ميلانو"], ["Naples", "نابولي"], ["Turin", "تورينو"],
    ["Florence", "فلورنسا"], ["Bologna", "بولونيا"], ["Venice", "البندقية"], ["Genoa", "جنوة"],
    ["Palermo", "باليرمو"], ["Verona", "فيرونا"], ["Pisa", "بيزا"], ["Bari", "باري"],
    ["Catania", "كاتانيا"], ["Brescia", "بريشيا"],
  ],
  Spain: [
    ["Madrid", "مدريد"], ["Barcelona", "برشلونة"], ["Valencia", "بلنسية"], ["Seville", "إشبيلية"],
    ["Zaragoza", "سرقسطة"], ["Málaga", "مالقة"], ["Bilbao", "بلباو"], ["Granada", "غرناطة"],
    ["Murcia", "مرسية"], ["Toledo", "طليطلة"], ["Córdoba", "قرطبة"], ["Palma", "بالما"],
  ],
  Portugal: [
    ["Lisbon", "لشبونة"], ["Porto", "بورتو"], ["Braga", "براغا"], ["Coimbra", "قلمرية"],
    ["Faro", "فارو"], ["Évora", "يابرة"], ["Setúbal", "شطوبر"], ["Aveiro", "أفيرو"],
  ],
  "United Kingdom": [
    ["London", "لندن"], ["Manchester", "مانشستر"], ["Birmingham", "برمنغهام"], ["Glasgow", "غلاسكو"],
    ["Liverpool", "ليفربول"], ["Edinburgh", "إدنبرة"], ["Leeds", "ليدز"], ["Bristol", "بريستول"],
    ["Sheffield", "شيفيلد"], ["Cardiff", "كارديف"], ["Belfast", "بلفاست"], ["Oxford", "أكسفورد"],
    ["Cambridge", "كامبريدج"], ["York", "يورك"],
  ],
  Ireland: [["Dublin", "دبلن"], ["Cork", "كورك"], ["Galway", "غالواي"], ["Limerick", "ليمريك"], ["Waterford", "ووترفورد"]],
  Netherlands: [["Amsterdam", "أمستردام"], ["Rotterdam", "روتردام"], ["The Hague", "لاهاي"], ["Utrecht", "أوترخت"], ["Eindhoven", "آيندهوفن"], ["Groningen", "خرونينغن"]],
  Belgium: [["Brussels", "بروكسل"], ["Antwerp", "أنتويرب"], ["Ghent", "غنت"], ["Liège", "لييج"], ["Bruges", "بروج"]],
  Switzerland: [["Zurich", "زيورخ"], ["Geneva", "جنيف"], ["Basel", "بازل"], ["Bern", "برن"], ["Lausanne", "لوزان"], ["Lucerne", "لوسرن"]],
  Austria: [["Vienna", "فيينا"], ["Salzburg", "سالزبورغ"], ["Graz", "غراتس"], ["Innsbruck", "إنسبروك"], ["Linz", "لينتس"]],
  Poland: [["Warsaw", "وارسو"], ["Kraków", "كراكوف"], ["Gdańsk", "غدانسك"], ["Łódź", "وودج"], ["Wrocław", "فروتسواف"], ["Poznań", "بوزنان"], ["Lublin", "لوبلين"]],
  Czechia: [["Prague", "براغ"], ["Brno", "برنو"], ["Ostrava", "أوسترافا"], ["Plzeň", "بلزن"], ["Olomouc", "أولوموك"]],
  Slovakia: [["Bratislava", "براتيسلافا"], ["Košice", "كوشيتسه"], ["Prešov", "بريشوف"], ["Nitra", "نيترا"]],
  Hungary: [["Budapest", "بودابست"], ["Debrecen", "ديبريتسن"], ["Szeged", "سيغد"], ["Miskolc", "ميشكولتس"], ["Pécs", "بيتش"]],
  Romania: [["Bucharest", "بوخارست"], ["Cluj-Napoca", "كلوج نابوكا"], ["Timișoara", "تيميشوارا"], ["Iași", "ياش"], ["Constanța", "كونستانتسا"], ["Brașov", "براشوف"]],
  Bulgaria: [["Sofia", "صوفيا"], ["Plovdiv", "بلوفديف"], ["Varna", "فارنا"], ["Burgas", "بورغاس"], ["Ruse", "روسه"]],
  Greece: [["Athens", "أثينا"], ["Thessaloniki", "سالونيك"], ["Patras", "باتراس"], ["Heraklion", "هيراكليون"], ["Larissa", "لاريسا"], ["Rhodes", "رودس"]],
  Croatia: [["Zagreb", "زغرب"], ["Split", "سبليت"], ["Rijeka", "رييكا"], ["Dubrovnik", "دوبروفنيك"], ["Osijek", "أوسييك"]],
  Serbia: [["Belgrade", "بلغراد"], ["Novi Sad", "نوفي ساد"], ["Niš", "نيش"], ["Kragujevac", "كراغوييفاتس"]],
  "Bosnia and Herzegovina": [["Sarajevo", "سراييفو"], ["Banja Luka", "بانيالوكا"], ["Tuzla", "توزلا"], ["Mostar", "موستار"]],
  Slovenia: [["Ljubljana", "ليوبليانا"], ["Maribor", "ماريبور"], ["Celje", "تسيليه"]],
  Montenegro: [["Podgorica", "بودغوريتسا"], ["Nikšić", "نيكشيتش"], ["Budva", "بودفا"]],
  Albania: [["Tirana", "تيرانا"], ["Durrës", "دوريس"], ["Vlorë", "فلوره"], ["Shkodër", "شقودرة"]],
  Macedonia: [["Skopje", "سكوبيه"], ["Bitola", "بيتولا"], ["Ohrid", "أوخريد"]],
  Kosovo: [["Pristina", "بريشتينا"], ["Prizren", "بريزرن"], ["Peja", "بييا"]],
  Sweden: [["Stockholm", "ستوكهولم"], ["Gothenburg", "غوتنبرغ"], ["Malmö", "مالمو"], ["Uppsala", "أوبسالا"], ["Linköping", "لينشوبينغ"], ["Kiruna", "كيرونا"]],
  Norway: [["Oslo", "أوسلو"], ["Bergen", "برغن"], ["Trondheim", "تروندهايم"], ["Stavanger", "ستافانغر"], ["Tromsø", "ترومسو"], ["Narvik", "نارفيك"]],
  Denmark: [["Copenhagen", "كوبنهاغن"], ["Aarhus", "آرهوس"], ["Odense", "أودنسه"], ["Aalborg", "ألبورغ"]],
  Finland: [["Helsinki", "هلسنكي"], ["Tampere", "تامبيري"], ["Turku", "توركو"], ["Oulu", "أولو"], ["Rovaniemi", "روفانييمي"]],
  Iceland: [["Reykjavík", "ريكيافيك"], ["Akureyri", "أكوريري"], ["Selfoss", "سيلفوس"]],
  Estonia: [["Tallinn", "تالين"], ["Tartu", "تارتو"], ["Narva", "نارفا"], ["Pärnu", "بارنو"]],
  Latvia: [["Riga", "ريغا"], ["Daugavpils", "دوغافبيلس"], ["Liepāja", "ليباجا"]],
  Lithuania: [["Vilnius", "فيلنيوس"], ["Kaunas", "كاوناس"], ["Klaipėda", "كلايبيدا"]],
  Belarus: [["Minsk", "مينسك"], ["Gomel", "غوميل"], ["Brest", "بريست"], ["Grodno", "غرودنو"], ["Vitebsk", "فيتيبسك"]],
  Ukraine: [["Kyiv", "كييف"], ["Kharkiv", "خاركيف"], ["Odesa", "أوديسا"], ["Dnipro", "دنيبرو"], ["Lviv", "لفيف"], ["Zaporizhzhia", "زابوريجيا"], ["Mykolaiv", "ميكولايف"], ["Chernihiv", "تشرنيغوف"]],
  Moldova: [["Chișinău", "كيشيناو"], ["Tiraspol", "تيراسبول"], ["Bălți", "بيلتسي"]],
  Russia: [
    ["Moscow", "موسكو"], ["Saint Petersburg", "سانت بطرسبرغ"], ["Novosibirsk", "نوفوسيبيرسك"],
    ["Yekaterinburg", "يكاترينبورغ"], ["Kazan", "قازان"], ["Nizhny Novgorod", "نيجني نوفغورود"],
    ["Samara", "سامارا"], ["Omsk", "أومسك"], ["Rostov-on-Don", "روستوف على الدون"], ["Ufa", "أوفا"],
    ["Krasnoyarsk", "كراسنويارسك"], ["Volgograd", "فولغوغراد"], ["Sochi", "سوتشي"], ["Vladivostok", "فلاديفوستوك"],
    ["Irkutsk", "إيركوتسك"], ["Murmansk", "مورمانسك"],
  ],
  Georgia: [["Tbilisi", "تبليسي"], ["Batumi", "باتومي"], ["Kutaisi", "كوتايسي"]],
  Armenia: [["Yerevan", "يريفان"], ["Gyumri", "غيومري"], ["Vanadzor", "فانادزور"]],
  Azerbaijan: [["Baku", "باكو"], ["Ganja", "غنجة"], ["Sumqayıt", "سومقاييت"]],
  Kazakhstan: [["Astana", "أستانا"], ["Almaty", "ألماتي"], ["Karaganda", "كاراغاندا"], ["Shymkent", "شيمكنت"], ["Aktobe", "أكتوبي"]],
  Uzbekistan: [["Tashkent", "طشقند"], ["Samarkand", "سمرقند"], ["Bukhara", "بخارى"], ["Namangan", "نامانغان"]],
  Turkmenistan: [["Ashgabat", "عشق آباد"], ["Türkmenabat", "تركمانابات"], ["Daşoguz", "داشوغوز"]],
  Kyrgyzstan: [["Bishkek", "بيشكك"], ["Osh", "أوش"], ["Jalal-Abad", "جلال آباد"]],
  Tajikistan: [["Dushanbe", "دوشنبه"], ["Khujand", "خوجند"], ["Bokhtar", "بختر"]],
  Afghanistan: [["Kabul", "كابول"], ["Kandahar", "قندهار"], ["Herat", "هرات"], ["Mazar-i-Sharif", "مزار شريف"], ["Jalalabad", "جلال آباد"]],
  Pakistan: [["Islamabad", "إسلام آباد"], ["Karachi", "كراتشي"], ["Lahore", "لاهور"], ["Peshawar", "بيشاور"], ["Quetta", "كويتا"], ["Multan", "ملتان"]],
  India: [
    ["New Delhi", "نيودلهي"], ["Mumbai", "مومباي"], ["Kolkata", "كولكاتا"], ["Chennai", "تشيناي"],
    ["Bengaluru", "بنغالورو"], ["Hyderabad", "حيدر آباد"], ["Ahmedabad", "أحمد آباد"], ["Jaipur", "جايبور"],
    ["Lucknow", "لكناو"], ["Varanasi", "فاراناسي"], ["Agra", "أغرة"], ["Amritsar", "أمريتسار"],
  ],
  Bangladesh: [["Dhaka", "دكا"], ["Chattogram", "شيتاغونغ"], ["Khulna", "خولنا"], ["Sylhet", "سيلهت"]],
  Nepal: [["Kathmandu", "كاتماندو"], ["Pokhara", "بوخارا"], ["Lalitpur", "لاليتبور"]],
  Bhutan: [["Thimphu", "تيمفو"], ["Paro", "بارو"]],
  "Sri Lanka": [["Colombo", "كولومبو"], ["Kandy", "كاندي"], ["Galle", "غالي"], ["Jaffna", "جافنا"]],
  "Maldives": [["Malé", "ماليه"], ["Addu", "أدو"]],
  China: [
    ["Beijing", "بكين"], ["Shanghai", "شنغهاي"], ["Guangzhou", "قوانغتشو"], ["Shenzhen", "شنتشن"],
    ["Chengdu", "تشنجدو"], ["Wuhan", "ووهان"], ["Xi'an", "شيآن"], ["Nanjing", "نانجينغ"],
    ["Hangzhou", "هانغتشو"], ["Tianjin", "تيانجين"], ["Chongqing", "تشونغتشينغ"], ["Harbin", "هاربين"],
    ["Urumqi", "أورومتشي"], ["Lhasa", "لاسا"],
  ],
  Mongolia: [["Ulaanbaatar", "أولان باتور"], ["Erdenet", "إردنيت"], ["Darkhan", "دارخان"]],
  "South Korea": [["Seoul", "سول"], ["Busan", "بوسان"], ["Incheon", "إنشيون"], ["Daegu", "دايغو"], ["Daejeon", "دايجون"], ["Gwangju", "غوانغجو"]],
  "North Korea": [["Pyongyang", "بيونغ يانغ"], ["Hamhung", "هامهونغ"], ["Chongjin", "تشونغجين"], ["Nampo", "نامبو"]],
  Japan: [["Tokyo", "طوكيو"], ["Osaka", "أوساكا"], ["Kyoto", "كيوتو"], ["Nagoya", "ناغويا"], ["Sapporo", "سابورو"], ["Fukuoka", "فوكوكا"], ["Hiroshima", "هيروشيما"], ["Sendai", "سينداي"], ["Nara", "نارا"], ["Kobe", "كوبي"]],
  Taiwan: [["Taipei", "تايبيه"], ["Kaohsiung", "كاوهسيونغ"], ["Taichung", "تايتشونغ"], ["Tainan", "تاينان"]],
  "Hong Kong": [["Hong Kong", "هونغ كونغ"], ["Kowloon", "كولون"]],
  Macao: [["Macao", "ماكاو"], ["Taipa", "تايبا"]],
  Vietnam: [["Hanoi", "هانوي"], ["Ho Chi Minh City", "مدينة هو تشي منه"], ["Da Nang", "دا نانغ"], ["Hue", "هوي"], ["Haiphong", "هايفونغ"]],
  Laos: [["Vientiane", "فيينتيان"], ["Luang Prabang", "لوانغ برابانغ"], ["Savannakhet", "سافاناخت"]],
  Cambodia: [["Phnom Penh", "بنوم بنه"], ["Siem Reap", "سيام ريب"], ["Battambang", "باتامبانغ"]],
  Thailand: [["Bangkok", "بانكوك"], ["Chiang Mai", "شيانغ ماي"], ["Phuket", "بوكيت"], ["Pattaya", "باتايا"], ["Ayutthaya", "أيوتهايا"]],
  Myanmar: [["Naypyidaw", "نايبيداو"], ["Yangon", "يانغون"], ["Mandalay", "ماندالاي"], ["Bagan", "باغان"]],
  Malaysia: [["Kuala Lumpur", "كوالالمبور"], ["George Town", "جورج تاون"], ["Johor Bahru", "جوهور بهرو"], ["Ipoh", "إيبوه"]],
  Singapore: [["Singapore", "سنغافورة"], ["Jurong", "جورونغ"]],
  Indonesia: [["Jakarta", "جاكرتا"], ["Surabaya", "سورابايا"], ["Bandung", "باندونغ"], ["Medan", "ميدان"], ["Bali", "بالي"], ["Yogyakarta", "يوغياكارتا"]],
  Philippines: [["Manila", "مانيلا"], ["Cebu", "سيبو"], ["Davao", "دافاو"], ["Quezon City", "كيزون"]],
  Brunei: [["Bandar Seri Begawan", "بندر سري بكاوان"], ["Kuala Belait", "كوالا بيلايت"]],
  "Timor-Leste": [["Dili", "ديلي"], ["Baucau", "باوكاو"]],
  Iraq: [["Baghdad", "بغداد"], ["Basra", "البصرة"], ["Mosul", "الموصل"], ["Erbil", "أربيل"], ["Najaf", "النجف"], ["Karbala", "كربلاء"], ["Kirkuk", "كركوك"], ["Sulaymaniyah", "السليمانية"]],
  Syria: [["Damascus", "دمشق"], ["Aleppo", "حلب"], ["Homs", "حمص"], ["Hama", "حماة"], ["Latakia", "اللاذقية"], ["Tartus", "طرطوس"], ["Raqqa", "الرقة"], ["Palmyra", "تدمر"]],
  Lebanon: [["Beirut", "بيروت"], ["Tripoli", "طرابلس"], ["Sidon", "صيدا"], ["Byblos", "جُبيل"], ["Tyre", "صور"]],
  Jordan: [["Amman", "عمّان"], ["Zarqa", "الزرقاء"], ["Irbid", "إربد"], ["Aqaba", "العقبة"], ["Petra", "البتراء"]],
  Israel: [["Jerusalem", "القدس"], ["Tel Aviv", "تل أبيب"], ["Haifa", "حيفا"], ["Beersheba", "بئر السبع"], ["Nazareth", "الناصرة"]],
  Palestine: [["Gaza", "غزة"], ["Ramallah", "رام الله"], ["Nablus", "نابلس"], ["Hebron", "الخليل"], ["Jericho", "أريحا"], ["Bethlehem", "بيت لحم"]],
  "Saudi Arabia": [["Riyadh", "الرياض"], ["Jeddah", "جدة"], ["Mecca", "مكة"], ["Medina", "المدينة"], ["Dammam", "الدمام"], ["Taif", "الطائف"], ["Tabuk", "تبوك"]],
  Kuwait: [["Kuwait City", "مدينة الكويت"], ["Al Ahmadi", "الأحمدي"], ["Hawalli", "حولي"]],
  Bahrain: [["Manama", "المنامة"], ["Muharraq", "المحرق"], ["Riffa", "الرفاع"]],
  Qatar: [["Doha", "الدوحة"], ["Al Rayyan", "الريان"], ["Al Wakrah", "الوكرة"]],
  "United Arab Emirates": [["Abu Dhabi", "أبو ظبي"], ["Dubai", "دبي"], ["Sharjah", "الشارقة"], ["Al Ain", "العين"], ["Ajman", "عجمان"], ["Ras Al Khaimah", "رأس الخيمة"]],
  Oman: [["Muscat", "مسقط"], ["Salalah", "صلالة"], ["Sohar", "صحار"], ["Nizwa", "نزوى"]],
  Yemen: [["Sana'a", "صنعاء"], ["Aden", "عدن"], ["Taiz", "تعز"], ["Hodeidah", "الحديدة"], ["Mukalla", "المكلا"]],
  Iran: [["Tehran", "طهران"], ["Isfahan", "أصفهان"], ["Mashhad", "مشهد"], ["Shiraz", "شيراز"], ["Tabriz", "تبريز"], ["Qom", "قم"], ["Ahvaz", "الأهواز"], ["Kerman", "كرمان"]],
  Cyprus: [["Nicosia", "نيقوسيا"], ["Limassol", "ليماسول"], ["Larnaca", "لارنكا"], ["Paphos", "بافوس"]],
  "N. Cyprus": [["North Nicosia", "شمال نيقوسيا"], ["Famagusta", "فاماغوستا"], ["Kyrenia", "كيرينيا"]],
  Egypt: [["Cairo", "القاهرة"], ["Alexandria", "الإسكندرية"], ["Giza", "الجيزة"], ["Port Said", "بورسعيد"], ["Suez", "السويس"], ["Luxor", "الأقصر"], ["Aswan", "أسوان"], ["Mansoura", "المنصورة"], ["Tanta", "طنطا"], ["Ismailia", "الإسماعيلية"], ["Asyut", "أسيوط"]],
  Libya: [["Tripoli", "طرابلس"], ["Benghazi", "بنغازي"], ["Misrata", "مصراتة"], ["Sabha", "سبها"], ["Tobruk", "طبرق"]],
  Tunisia: [["Tunis", "تونس"], ["Sfax", "صفاقس"], ["Sousse", "سوسة"], ["Kairouan", "القيروان"], ["Bizerte", "بنزرت"], ["Gabès", "قابس"]],
  Algeria: [["Algiers", "الجزائر"], ["Oran", "وهران"], ["Constantine", "قسنطينة"], ["Annaba", "عنابة"], ["Tlemcen", "تلمسان"], ["Ghardaïa", "غرداية"]],
  Morocco: [["Rabat", "الرباط"], ["Casablanca", "الدار البيضاء"], ["Marrakesh", "مراكش"], ["Fez", "فاس"], ["Tangier", "طنجة"], ["Agadir", "أكادير"], ["Meknes", "مكناس"], ["Oujda", "وجدة"]],
  "Western Sahara": [["Laayoune", "العيون"], ["Dakhla", "الداخلة"]],
  Mauritania: [["Nouakchott", "نواكشوط"], ["Nouadhibou", "نواذيبو"], ["Kiffa", "كيفة"]],
  Mali: [["Bamako", "باماكو"], ["Timbuktu", "تمبكتو"], ["Gao", "غاو"], ["Ségou", "سيغو"]],
  Niger: [["Niamey", "نيامي"], ["Zinder", "زندر"], ["Agadez", "أغاديز"]],
  Chad: [["N'Djamena", "نجامينا"], ["Moundou", "موندو"], ["Abéché", "أبشي"]],
  Sudan: [["Khartoum", "الخرطوم"], ["Omdurman", "أم درمان"], ["Port Sudan", "بورتسودان"], ["Kassala", "كسلا"], ["Nyala", "نيالا"]],
  "South Sudan": [["Juba", "جوبا"], ["Malakal", "مالاكال"], ["Wau", "واو"]],
  Ethiopia: [["Addis Ababa", "أديس أبابا"], ["Gondar", "غوندار"], ["Mekele", "مقلي"], ["Dire Dawa", "دير داوا"], ["Lalibela", "لاليبيلا"]],
  Eritrea: [["Asmara", "أسمرة"], ["Massawa", "مصوع"], ["Keren", "كرن"]],
  Djibouti: [["Djibouti City", "جيبوتي"], ["Ali Sabieh", "علي صبيح"]],
  Somalia: [["Mogadishu", "مقديشو"], ["Hargeisa", "هرجيسا"], ["Kismayo", "كيسمايو"], ["Bosaso", "بوصاصو"]],
  Somaliland: [["Hargeisa", "هرجيسا"], ["Berbera", "بربرة"], ["Burao", "بوراو"]],
  Kenya: [["Nairobi", "نيروبي"], ["Mombasa", "مومباسا"], ["Kisumu", "كيسومو"], ["Nakuru", "ناكورو"]],
  Tanzania: [["Dodoma", "دودوما"], ["Dar es Salaam", "دار السلام"], ["Zanzibar", "زنجبار"], ["Arusha", "أروشا"], ["Mwanza", "موانزا"]],
  Uganda: [["Kampala", "كمبالا"], ["Entebbe", "إنتيبي"], ["Gulu", "غولو"]],
  Rwanda: [["Kigali", "كيغالي"], ["Butare", "بوتاري"], ["Gisenyi", "غيسيني"]],
  Burundi: [["Gitega", "غيتيغا"], ["Bujumbura", "بوجومبورا"]],
  "DR Congo": [["Kinshasa", "كينشاسا"], ["Lubumbashi", "لوبومباشي"], ["Goma", "غوما"], ["Kisangani", "كيسانغاني"]],
  Congo: [["Brazzaville", "برازفيل"], ["Pointe-Noire", "بوانت نوار"]],
  Gabon: [["Libreville", "ليبرفيل"], ["Port-Gentil", "بورت جنتيل"]],
  Cameroon: [["Yaoundé", "ياوندي"], ["Douala", "دوالا"], ["Garoua", "غاروا"]],
  "Central African Republic": [["Bangui", "بانغي"], ["Bimbo", "بيمبو"]],
  Nigeria: [["Abuja", "أبوجا"], ["Lagos", "لاغوس"], ["Kano", "كانو"], ["Ibadan", "إبادان"], ["Port Harcourt", "بورت هاركورت"], ["Benin City", "بنين سيتي"]],
  Ghana: [["Accra", "أكرا"], ["Kumasi", "كوماسي"], ["Tamale", "تامالي"], ["Cape Coast", "كيب كوست"]],
  "Côte d'Ivoire": [["Yamoussoukro", "ياموسوكرو"], ["Abidjan", "أبيدجان"], ["Bouaké", "بواكي"]],
  Senegal: [["Dakar", "داكار"], ["Saint-Louis", "سانت لويس"], ["Thiès", "تييس"]],
  Guinea: [["Conakry", "كوناكري"], ["Kankan", "كانكان"], ["Nzérékoré", "نزيريكوري"]],
  "Guinea-Bissau": [["Bissau", "بيساو"], ["Bafatá", "بافاتا"]],
  "Sierra Leone": [["Freetown", "فريتاون"], ["Bo", "بو"], ["Kenema", "كينما"]],
  Liberia: [["Monrovia", "مونروفيا"], ["Buchanan", "بوكانان"]],
  Togo: [["Lomé", "لومي"], ["Sokodé", "سوكودي"]],
  Benin: [["Porto-Novo", "بورتو نوفو"], ["Cotonou", "كوتونو"], ["Parakou", "باراكو"]],
  "Burkina Faso": [["Ouagadougou", "واغادوغو"], ["Bobo-Dioulasso", "بوبو ديولاسو"]],
  Gambia: [["Banjul", "بانجول"], ["Serekunda", "سيريكوندا"]],
  "Cabo Verde": [["Praia", "برايا"], ["Mindelo", "مينديلو"]],
  "São Tomé and Principe": [["São Tomé", "ساو تومي"], ["Santo António", "سانتو أنطونيو"]],
  Angola: [["Luanda", "لواندا"], ["Huambo", "هوامبو"], ["Benguela", "بنغيلا"]],
  Zambia: [["Lusaka", "لوساكا"], ["Kitwe", "كيتوي"], ["Livingstone", "ليفينغستون"]],
  Zimbabwe: [["Harare", "هراري"], ["Bulawayo", "بولاوايو"], ["Victoria Falls", "شلالات فيكتوريا"]],
  Malawi: [["Lilongwe", "ليلونغوي"], ["Blantyre", "بلانتير"], ["Mzuzu", "مزوزو"]],
  Mozambique: [["Maputo", "مابوتو"], ["Beira", "بيرا"], ["Nampula", "نامبولا"]],
  Madagascar: [["Antananarivo", "أنتاناناريفو"], ["Toamasina", "تواماسينا"], ["Nosy Be", "نوسي بي"]],
  Mauritius: [["Port Louis", "بورت لويس"], ["Curepipe", "كيوربايب"]],
  Seychelles: [["Victoria", "فيكتوريا"], ["Anse Royale", "أنس رويال"]],
  Comoros: [["Moroni", "موروني"], ["Mutsamudu", "موتسامودو"]],
  Botswana: [["Gaborone", "غابورون"], ["Francistown", "فرانسيستاون"], ["Maun", "ماون"]],
  Namibia: [["Windhoek", "ويندهوك"], ["Walvis Bay", "خليج والفيس"], ["Swakopmund", "سواكوبموند"]],
  "South Africa": [["Pretoria", "بريتوريا"], ["Cape Town", "كيب تاون"], ["Johannesburg", "جوهانسبرغ"], ["Durban", "ديربان"], ["Port Elizabeth", "بورت إليزابيث"], ["Bloemfontein", "بلومفونتين"]],
  Lesotho: [["Maseru", "ماسيرو"], ["Teyateyaneng", "تيياتيانينغ"]],
  Eswatini: [["Mbabane", "مبابان"], ["Manzini", "مانزيني"]],
  "United States of America": [
    ["Washington", "واشنطن"], ["New York", "نيويورك"], ["Los Angeles", "لوس أنجلوس"], ["Chicago", "شيكاغو"],
    ["Houston", "هيوستن"], ["Miami", "ميامي"], ["Seattle", "سياتل"], ["San Francisco", "سان فرانسيسكو"],
    ["Boston", "بوسطن"], ["Denver", "دنفر"], ["Atlanta", "أتلانتا"], ["New Orleans", "نيو أورلينز"],
    ["Las Vegas", "لاس فيغاس"], ["Philadelphia", "فيلادلفيا"], ["Detroit", "ديترويت"], ["Phoenix", "فينيكس"],
  ],
  Canada: [["Ottawa", "أوتاوا"], ["Toronto", "تورونتو"], ["Montreal", "مونتريال"], ["Vancouver", "فانكوفر"], ["Calgary", "كالغاري"], ["Quebec City", "مدينة كيبك"], ["Edmonton", "إدمونتون"], ["Winnipeg", "وينيبيغ"]],
  Mexico: [["Mexico City", "مكسيكو سيتي"], ["Guadalajara", "غوادالاخارا"], ["Monterrey", "مونتيري"], ["Puebla", "بويبلا"], ["Cancún", "كانكون"], ["Oaxaca", "واهاكا"], ["Tijuana", "تيخوانا"]],
  Guatemala: [["Guatemala City", "غواتيمالا"], ["Antigua", "أنتيغوا"], ["Quetzaltenango", "كيتزالتينانغو"]],
  Belize: [["Belize City", "بليز سيتي"], ["Belmopan", "بلموبان"]],
  Honduras: [["Tegucigalpa", "تيغوسيغالبا"], ["San Pedro Sula", "سان بيدرو سولا"]],
  "El Salvador": [["San Salvador", "سان سلفادور"], ["Santa Ana", "سانتا آنا"]],
  Nicaragua: [["Managua", "ماناغوا"], ["León", "ليون"], ["Granada", "غرناطة"]],
  "Costa Rica": [["San José", "سان خوسيه"], ["Alajuela", "ألاخويلا"], ["Cartago", "كارتاغو"]],
  Panama: [["Panama City", "بنما سيتي"], ["Colón", "كولون"], ["David", "دافيد"]],
  Cuba: [["Havana", "هافانا"], ["Santiago de Cuba", "سانتياغو دي كوبا"], ["Trinidad", "ترينيداد"]],
  Jamaica: [["Kingston", "كينغستون"], ["Montego Bay", "مونتغو باي"]],
  Haiti: [["Port-au-Prince", "بورت أو برانس"], ["Cap-Haïtien", "كاب هايتيان"]],
  "Dominican Republic": [["Santo Domingo", "سانتو دومينغو"], ["Santiago", "سانتياغو"], ["Punta Cana", "بونتا كانا"]],
  "Puerto Rico": [["San Juan", "سان خوان"], ["Ponce", "بونس"]],
  Colombia: [["Bogotá", "بوغوتا"], ["Medellín", "ميديين"], ["Cali", "كالي"], ["Cartagena", "كارتاخينا"], ["Barranquilla", "بارانكيا"]],
  Venezuela: [["Caracas", "كاراكاس"], ["Maracaibo", "ماراكايبو"], ["Valencia", "بلنسية"], ["Mérida", "ميريدا"]],
  Ecuador: [["Quito", "كيتو"], ["Guayaquil", "غواياكيل"], ["Cuenca", "كوينكا"]],
  Peru: [["Lima", "ليما"], ["Cusco", "كوسكو"], ["Arequipa", "أريكيبا"], ["Trujillo", "تروخيو"]],
  Bolivia: [["La Paz", "لاباز"], ["Santa Cruz", "سانتا كروز"], ["Sucre", "سوكري"], ["Potosí", "بوتوسي"]],
  Brazil: [["Brasília", "برازيليا"], ["São Paulo", "ساو باولو"], ["Rio de Janeiro", "ريو دي جانيرو"], ["Salvador", "سلفادور"], ["Recife", "ريسيفي"], ["Fortaleza", "فورتاليزا"], ["Manaus", "ماناوس"], ["Porto Alegre", "بورتو أليغري"]],
  Paraguay: [["Asunción", "أسونسيون"], ["Ciudad del Este", "سيوداد ديل إستي"]],
  Uruguay: [["Montevideo", "مونتيفيديو"], ["Punta del Este", "بونتا ديل إستي"], ["Salto", "سالто"]],
  Argentina: [["Buenos Aires", "بوينس آيرس"], ["Córdoba", "قرطبة"], ["Rosario", "روزاريو"], ["Mendoza", "ميندوزا"], ["Salta", "سالطا"], ["Ushuaia", "أوشوايا"]],
  Chile: [["Santiago", "سانتياغو"], ["Valparaíso", "فالبارايسو"], ["Concepción", "كونسيبسيون"], ["Antofagasta", "أنتوفاغاستا"]],
  Guyana: [["Georgetown", "جورج تاون"], ["Linden", "ليندن"]],
  Suriname: [["Paramaribo", "باراماريبو"], ["Nieuw Nickerie", "نيو نيكيري"]],
  "Trinidad and Tobago": [["Port of Spain", "بورت أوف سبين"], ["San Fernando", "سان فرناندو"]],
  Bahamas: [["Nassau", "ناساو"], ["Freeport", " فريبورت"]],
  Barbados: [["Bridgetown", "بريدجتاون"], ["Speightstown", "سبايتستاون"]],
  "New Zealand": [["Wellington", "ويلينغتون"], ["Auckland", "أوكلاند"], ["Christchurch", "كرايستشيرش"], ["Queenstown", "كوينزتاون"]],
  Australia: [["Canberra", "كانبرا"], ["Sydney", "سيدني"], ["Melbourne", "ملبورن"], ["Brisbane", "بريزبين"], ["Perth", "بيرث"], ["Adelaide", "أديلايد"], ["Darwin", "داروين"], ["Hobart", "هوبارت"]],
  "Papua New Guinea": [["Port Moresby", "بورت مورسبي"], ["Lae", "لاي"]],
  Fiji: [["Suva", "سوفا"], ["Nadi", "نادي"]],
  Greenland: [["Nuuk", "نوك"], ["Sisimiut", "سيسيميوت"], ["Ilulissat", "إيلوليسات"]],
};

// How many names a country has; the country card uses it to promise the player
// that the list is long enough.
export function cityCount(name) {
  return (CITIES[name] || []).length;
}

// Attach a per-country list of names, in the language the map is showing, to a
// world. Called once per world; the arrays are plain strings afterwards.
export function buildCityNames(world) {
  if (!world.cityNames) {
    world.cityNames = {};
    world.cityCursor = {};
  }
  const lang = getLang();
  for (const c of world.countries) {
    if (world.cityNames[c.id]) continue;
    const list = CITIES[c.name];
    if (!list) {
      world.cityNames[c.id] = [];
      world.cityCursor[c.id] = 0;
      continue;
    }
    world.cityNames[c.id] = list.map((pair) => (lang === "en" ? pair[0] : pair[1]));
    if (world.cityCursor[c.id] == null) world.cityCursor[c.id] = 0;
  }
  world.cityLang = lang;
  return world.cityNames;
}

// A language switch invalidates the cached spellings only, not the used names.
export function resetCityNames(world) {
  if (!world) return;
  world.cityNames = null;
}
