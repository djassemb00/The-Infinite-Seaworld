# Infinite Seaworld — Android (APK/AAB)

اللعبة مبنية بالويب (Three.js + Vite) ومغلّفة بـ **Capacitor** في تطبيق
أندرويد أصلي الهيكل. مجلد `android/` جاهز؛ التعديلات على اللعبة تظهر في
التطبيق بعد `npm run android:sync`.

## المتطلبات (مرة واحدة على جهازك)
- **Android Studio** (مجاني: https://developer.android.com/studio) — يثبّت
  معه Android SDK و JDK تلقائياً.

## بناء التطبيق
```bash
npm install
npm run android:sync     # يبني اللعبة (dist) وينسخها داخل التطبيق
npm run android:open     # يفتح مشروع android/ في Android Studio
```
في Android Studio:
- **تشغيل فوري:** زر Run ▶ مع هاتف موصول (تفعيل USB debugging) أو محاكٍ.
- **ملف APK للتثبيت المباشر:** Build → Build APK(s).
- **النشر على Google Play:** Build → Generate Signed App Bundle/App APK
  (صيغة AAB) مع مفتاح توقيع (keystore) تنشئه أول مرة من نفس القائمة.

## إعدادات مهمة
- اسم التطبيق ومعرّفه في `capacitor.config.json`:
  `appName: Infinite Seaworld`، `appId: com.infiniteseaworld.game`
  (غيّر appId قبل النشر إن أردت نطاقاً خاصاً بك).
- أيقونة التطبيق: `android/app/src/main/res/mipmap-*` (استبدلها بصورتك).
- التحكم باللمس مدعوم أصلاً في اللعبة (`src/touch.js`).

> ملاحظة: لا يمكن تجميع الـ APK داخل بيئة التطوير السحابية هذه لعدم
> توفر Java/Android SDK فيها؛ المشروع نفسه كامل وجاهز للبناء محلياً.
