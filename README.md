# عالم البحار اللانهائي — The Infinite Seaworld

عالم ثلاثي الأبعاد مفتوح مصمَّم أولًا للهواتف، في ملف HTML واحد: **بحر فقط، لا نهاية له**. لا جزر ولا كنوز ولا مخلوقات — أنت وقاربك والموج وأفق مفتوح. تبحر حيث تشاء وتصنع مسافتك.

A mobile-first 3D open world in a single HTML file: **nothing but an endless ocean**. No islands, no treasure, no creatures — just you, a sailboat, the swell and an open horizon.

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

- **بحر لا نهائي فقط:** بلاطة موجية واحدة (1000×1000 وحدة، 88×88 مقطعًا) تُعاد مركزتها مع القارب إلى ما لا نهاية — بلا جزر، بلا عوائق، بلا تحميل.
- **موج حقيقي الشكل:** ثلاثة أنماط موجية متراكبة تُحرّك الرؤوس كل إطار، والقارب يصعد وينزل مع الموج ويميل في المنعطفات.
- **أثر خلف القارب:** رغوة تتفرّع من المؤخرة وتتلاشى، وعلامات بيضاء (whitecaps) متناثرة على سطح الماء.
- **واجهة هادئة:** سرعة بالعقد، مقياس سرعة، بوصلة، المسافة المقطوعة وأقصى مسافة محفوظة، وخريطة دائرية تعرض الماء فقط.
- **صوت محيط:** هدير محرك يتغيّر مع السرعة + ضجيج أمواج، مُصنَّعان بالكود بالكامل.

## التقنية — Tech notes

- **Three.js r149** (بناء UMD كامل) مضمّن محليًا في `vendor/three.min.js` — لا CDN، لا يعتمد على الشبكة، رخصة MIT (`vendor/THREE-LICENSE.txt`).
- رندر `WebGLRenderer` بإضاءة `MeshPhongMaterial` مسطّحة (low-poly)، ضباب أفقي يندمج مع السماكة، وسماء ShaderMaterial بتدرّج وشمس.
- **أداء الهاتف:** لا ظلال، `pixelRatio` مقيّد، تقليل دقة تلقائي عند انخفاض الإطارات (adaptive resolution)، تحديث الموج 7742 رأسًا/إطارًا مع حساب normals بمعدل إطارين، وعدد كائنات ثابت في المشهد (بلا توليد أو حذف ديناميكي ⇒ بلا تسريب ذاكرة).
- **صوت مُصنَّع بالكود** عبر WebAudio: هدير محرك يتغير مع السرعة وضجيج أمواج — بلا ملفات صوتية.
- **RTL / عربي:** واجهة عربية بالكامل مع `dir="rtl"`، وتخطيط HUD مثبَّت على الحواف الفيزيائية حتى لا ينقلب.
- ملفات المشروع:
  - `index.html` — الواجهة والـ HUD وشاشات البدء/الإيقاف.
  - `game.js` — كامل محرّك اللعبة (البحر اللامتناهي، القارب، الكاميرا، الصوت، الحلقة الرئيسية).
  - `vendor/three.min.js` — Three.js r149 (MIT).
  - `build.js` — يدمج كل شيء في `infinite-seaworld.html` (ملف واحد ~660 KB يعمل بالفتح المباشر).

## أفكار للتوسيع — Possible next steps

دورة ليل/نهار وطقس (مطر، ضباب)، عواصف وأمواج أعلى، أسماك تطير أو حيتان تُشاهَد بعيدًا، سباق مسافات/زمن، ومؤثرات ما بعد المعالجة (bloom على الماء).

---

المشروع مبني على Three.js (c) 2023 Three.js Authors، رخصة MIT.
