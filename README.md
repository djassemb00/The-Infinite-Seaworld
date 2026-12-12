# عالم البحار اللانهائي — The Infinite Seaworld

عالم ثلاثي الأبعاد مفتوح (Open World) مصمَّم أولًا للهواتف، في ملف HTML واحد: تبحر بقارب شراعي في محيط لا ينتهي، تجمع الكنوز المضيئة، تكتشف الجزر والنباتات المرجانية، وتشاهد الدلافين وطيور النورس.

A mobile-first 3D open world in a single HTML file: sail a boat across an endless procedurally generated ocean, collect glowing treasure, discover islands, coral reefs, dolphins and seagulls.

---

## تشغيل اللعبة — How to run

| الطريقة | الطريقة |
|---|---|
| **الأسهل:** افتح `infinite-seaworld.html` مباشرة في المتصفح (يعمل بدون إنترنت وبدون سيرفر). | **Easiest:** open `infinite-seaworld.html` directly in a browser — fully offline, no server needed. |
| أو قدّم المجلد عبر أي سيرفر ثابت وافتح `index.html`. | Or serve the folder and open `index.html`. |

```bash
# optional local server
python3 -m http.server 8080     # then open http://localhost:8080/index.html
node build.js                   # rebuild the single-file version after editing
```

## التحكم — Controls

| الهاتف | Phone | الكمبيوتر | Desktop |
|---|---|---|---|
| عصا التحكم اليمنى: للأعلى = إبحار، يمين/يسار = توجيه | Right joystick: up = throttle, left/right = steer | `W A S D` أو الأسهم | `W A S D` / arrow keys |
| زر ⚡ = تعزيز السرعة | ⚡ button = boost | `Space` / `Shift` | `Space` / `Shift` |
| 📱 = التوجيه بإمالة الهاتف | 📱 = tilt steering (gyro) | — | — |
| ⏸ = إيقاف مؤقت | ⏸ = pause | `P` / `Esc` | `P` / `Esc` |

## ما يوجد في العالم — What's in the world

- **محيط لا نهائي:** بلاطة موجية تُعاد مركزتها مع القارب، وجزر تُولَّد وتُحذف حسب موقعك (بلا حدود ولا تحميل).
- **كنوز مضيئة:** تظهر دائمًا حولك بمسافة معقولة، وعند جمعها تنفجر شرارات وتُعزف نغمة، وتُحفظ أفضل نتيجة في `localStorage`.
- **جزر عشوائية:** رمل ومرجان ونخيل، مع ارتداد ناعم عند الاصطدام بالساحل.
- **حياة بحرية:** أسراب أسماك تحت السطح، فقاعات، دولفين/أسماك، طيور نورس تحلّق حولك، أثر رغوة خلف القارب.
- **منارة:** ضوء وامض يعمل كعلامة إرشاد في المحيط.
- **واجهة كاملة:** عدّاد كنوز، سرعة بالعقد، بوصلة، مسافة مقطوعة، خريطة مصغّرة دائرية، رسائل، إيقاف مؤقت، وإعداد الصوت.

## التقنية — Tech notes

- **Three.js r149** (بناء UMD كامل) مضمّن محليًا في `vendor/three.min.js` — لا CDN، لا يعتمد على الشبكة، رخصة MIT (`vendor/THREE-LICENSE.txt`).
- رندر `WebGLRenderer` بإضاءة `MeshPhongMaterial` مسطّحة (low-poly)، ضباب أفقي يندمج مع السماكة، وسماء ShaderMaterial بتدرّج وشمس.
- **أداء الهاتف:** لا ظلال، `pixelRatio` مقيّد، تقليل دقة تلقائي عند انخفاض الإطارات (adaptive resolution)، تحديث الموج 7742 رأسًا/إطارًا مع حساب normals بمعدل إطارين، تجميع أوراق النخيل في `InstancedMesh`، تخفيف تفاصيل الجزر والمنارات البعيدة، وإعادة تدوير كل الكائنات (لا تسريب ذاكرة).
- **صوت مُصنَّع بالكود** عبر WebAudio: هدير محرك يتغير مع السرعة، ضجيج أمواج، ونغمات جمع الكنوز — بلا ملفات صوتية.
- **RTL / عربي:** واجهة عربية بالكامل مع `dir="rtl"`، وتخطيط HUD مثبَّت على الحواف الفيزيائية حتى لا ينقلب.
- ملفات المشروع:
  - `index.html` — الواجهة والـ HUD وشاشات البدء/الإيقاف.
  - `game.js` — كامل محرّك اللعبة (العالم، القارب، الكاميرا، الصوت، الحلقة الرئيسية).
  - `vendor/three.min.js` — Three.js r149 (MIT).
  - `build.js` — يدمج كل شيء في `infinite-seaworld.html` (ملف واحد ~660 KB يعمل بالفتح المباشر).

## أفكار للتوسيع — Possible next steps

طقس وليل/نهار، جزر يمكن النزول عليها، قراصنة وأعداء، متجر ترقيات للقارب، حفظ الجلسة، مؤثرات ما بعد المعالجة (bloom للماء)، وقيادة أفضل عبر GPS الحقيقي.

---

المشروع مبني على Three.js (c) 2023 Three.js Authors، رخصة MIT.
