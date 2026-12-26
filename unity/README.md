# Unity / Android vertical slice

هذا المجلد هو مشروع Unity 6 المستهدف للعبة. النموذج المتصفحي في جذر Repository يبقى أداة تحقق سريعة، ولا يُستخدم كبديل لبناء Android.

## فتح المشروع

1. ثبّت Unity Hub وإصدار **Unity 6** (المشروع مشار إليه بـ`6000.0.0f1`).
2. افتح مجلد `unity/` من Unity Hub.
3. انتظر حل حزم URP وTest Framework عبر Package Manager.
4. من قائمة المحرر اختر **SeaWorld → Create Main Scene**.
5. افتح `Assets/Scenes/Main.unity` واضغط **Play**.

المشهد يُنشأ برمجيًا ولا يحتاج أصولًا فنية خارجية في هذه المرحلة. يحتوي على player بسيط، كاميرا، إضاءة، محيط، ومولد قطع حول اللاعب.

## البنية

- `Assets/Scripts/Core/`: نواة C# خالصة للحاش والبذور والإحداثيات و`TerrainSampler`.
- `Assets/Scripts/Runtime/`: meshes والـstreaming والمحيط واللاعب و`SeaWorldBootstrap`، و`BuildingAssetLibrary` و`BuildingInstance` لتحميل GLB وLOD وColliders.
- `Assets/Shaders/SeaWorldTerrain.shader`: عرض ألوان قمم التضاريس بـURP.
- `Assets/Editor/SeaWorldSceneBuilder.cs`: إنشاء المشهد من قائمة المحرر.
- `Assets/Tests/Editor/WorldCoreTests.cs`: اختبارات EditMode وقيم مرجعية من النموذج المتصفحي.

## الاختبارات

من Unity Test Framework افتح **Window → General → Test Runner → EditMode** وشغّل `WorldCoreTests` و`BuildingManifestTests`.

> لم يتم تشغيل Unity في بيئة البناء الحالية لأن محرر Unity غير مثبت هنا. الكود والاختبارات أُضيفوا ليُراجعوا ويُشغّلوا داخل Unity 6؛ لا تدّعِ هذه المرحلة نجاح build Android بعد.

## استيراد الأصول المخبزة

1. شغّل CLI ثم سكربت Blender كما هو موثق في `tools/README.md`.
2. انسخ `manifest.json` وملفات `*.lod*.glb` إلى `Assets/Resources/Buildings/`.
3. اسمح لـUnity باستيراد GLB كن models/prefabs.
4. عند إنشاء المشهد، سيُعيّن `SeaWorldBootstrap.buildingManifest` تلقائيًا إذا وجد `Assets/Resources/Buildings/manifest.json`؛ وإلا عيّنه يدويًا في Inspector.
5. سيحمّل `BuildingAssetLibrary` النماذج ويفعّل LOD حسب المسافة ويضيف Box Collider عند عدم وجود collider في النموذج.

## الخطوة التالية

- إضافة shader ماء مخصص وURP mobile quality settings.
- إضافة character physics واللمس وNavMesh.
- تشغيل تصدير Blender الفعلي ثم اختبار استيراد GLB وLOD وColliders داخل Unity، وربط RegionBlueprint بالمولّدات الموصوفة في `PLAN.md`.
