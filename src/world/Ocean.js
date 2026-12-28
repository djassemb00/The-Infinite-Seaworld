import * as THREE from 'three';
import { createOceanNormalTexture } from './ocean-texture.js';
import { OceanDepth } from './ocean-depth.js';
import { WORLD_BOUNDS } from './terrain.js';
import { significantWaveHeight } from './wind.js';

const depthShader = `
  uniform sampler2D uTerrainHeightMap;
  uniform vec2 uDepthCenter;
  uniform float uDepthRange;
  uniform float uDepthEnabled;

  float oceanTerrainHeight(vec2 p) {
    if (uDepthEnabled < 0.5) return -1000.0;
    vec2 uv = (p - uDepthCenter) / uDepthRange + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return -1000.0;
    // The red channel stores height in the range -50..50 metres.
    return texture2D(uTerrainHeightMap, uv).r * 100.0 - 50.0;
  }
`;

const vertexShader = `
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindSpeed;
  uniform float uWaveAmp;
  varying vec3 vWorldPosition;
  varying float vWave;
  #include <fog_pars_vertex>
  ${depthShader}

  // Long swells are resolved by the mesh. Smaller ripples are added in the
  // fragment shader so the horizon does not become a flat blue polygon.
  float oceanSwell(vec2 p, float t) {
    vec2 windPerp = vec2(-uWindDir.y, uWindDir.x);
    float a = sin(dot(p, uWindDir * 0.053) + t * (0.72 + uWindSpeed * 0.45)) * 0.42;
    float b = sin(dot(p, windPerp * 0.062) + t * 0.61) * 0.28;
    float c = sin(dot(p, (uWindDir * 0.8 + windPerp * 0.6) * 0.088) + t * 1.03) * 0.14;
    float d = sin(dot(p, (uWindDir * 0.6 - windPerp * 0.8) * 0.144) + t * 1.35) * 0.06;
    return a + b + c + d;
  }

  void main() {
    // Displace in world space. The mesh follows the player, but the wave field
    // must stay anchored to the world instead of sliding with the camera.
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float terrainHeight = oceanTerrainHeight(worldPosition.xz);
    float depth = max(0.0, -terrainHeight);
    // Waves lose height in shallow water instead of cutting through the beach.
    float shoreAttenuation = mix(0.06, 1.0, smoothstep(0.0, 4.0, depth));
    float wave = oceanSwell(worldPosition.xz, uTime) * shoreAttenuation * uWaveAmp;
    worldPosition.y += wave;
    vWorldPosition = worldPosition.xyz;
    vWave = wave;
    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const fragmentShader = `
  uniform float uTime;
  uniform vec3 uShallowColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShoreColor;
  uniform vec3 uSkyColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec2 uWindDir;
  uniform float uWindSpeed;
  uniform float uWaveAmp;
  uniform sampler2D uNormalMap;
  uniform vec3 uCameraPosition;
  uniform float uUnderwater;
  uniform vec4 uWorldBounds;
  varying vec3 vWorldPosition;
  varying float vWave;
  #include <fog_pars_fragment>
  ${depthShader}

  vec2 oceanRippleGradient(vec2 p, float t, float detail) {
    vec2 gradient = vec2(0.0);
    vec2 windPerp = vec2(-uWindDir.y, uWindDir.x);
    vec2 k0 = uWindDir * 0.053;
    vec2 k1 = windPerp * 0.062;
    vec2 k2 = (uWindDir * 0.8 + windPerp * 0.6) * 0.088;
    vec2 k3 = (uWindDir * 0.6 - windPerp * 0.8) * 0.144;
    gradient += k0 * cos(dot(p, k0) + t * (0.72 + uWindSpeed * 0.45)) * 0.42;
    gradient += k1 * cos(dot(p, k1) + t * 0.61) * 0.28;
    gradient += k2 * cos(dot(p, k2) + t * 1.03) * 0.14;
    gradient += k3 * cos(dot(p, k3) + t * 1.35) * 0.06;

    // Medium waves are visible in the shading even between mesh vertices.
    vec2 k4 = uWindDir * 0.22;
    vec2 k5 = windPerp * 0.29;
    float mediumDetail = 0.25 + detail * 0.75;
    gradient += k4 * cos(dot(p, k4) + t * (1.55 + uWindSpeed * 0.6)) * 0.045 * mediumDetail * (0.55 + 0.45 * uWaveAmp);
    gradient += k5 * cos(dot(p, k5) + t * 1.85) * 0.025 * mediumDetail * (0.55 + 0.45 * uWaveAmp);

    // Warp only the fine ripples to avoid a regular interference pattern.
    vec2 rippleP = p + vec2(
      sin(p.y * 0.13 + t * 0.40),
      cos(p.x * 0.11 - t * 0.30)
    ) * 2.0;
    vec2 k6 = vec2(0.72, -0.43);
    vec2 k7 = vec2(-0.91, -0.57);
    gradient += k6 * cos(dot(rippleP, k6) + t * 2.80) * 0.007 * detail;
    gradient += k7 * cos(dot(rippleP, k7) + t * 3.30) * 0.004 * detail;
    return gradient;
  }

  void main() {
    if (vWorldPosition.x < uWorldBounds.x || vWorldPosition.x > uWorldBounds.y
      || vWorldPosition.z < uWorldBounds.z || vWorldPosition.z > uWorldBounds.w) discard;
    float terrainHeight = oceanTerrainHeight(vWorldPosition.xz);
    float depth = max(0.0, -terrainHeight);
    float shallow = 1.0 - smoothstep(0.0, 8.0, depth);
    float shoreAttenuation = smoothstep(0.0, 3.0, depth);
    vec3 viewDirection = normalize(uCameraPosition - vWorldPosition);
    float cameraDistance = length(uCameraPosition - vWorldPosition);
    float detail = 1.0 - smoothstep(90.0, 1200.0, cameraDistance);
    vec2 gradient = oceanRippleGradient(vWorldPosition.xz, uTime, detail);
    vec2 detailUvA = vWorldPosition.xz / 28.0 + vec2(uTime * 0.012, uTime * 0.007)
      + uWindDir * uTime * 0.004;
    vec2 detailUvB = vWorldPosition.xz / 53.0 + vec2(-uTime * 0.009, uTime * 0.014);
    vec4 detailA = texture2D(uNormalMap, detailUvA);
    vec4 detailB = texture2D(uNormalMap, detailUvB);
    vec2 textureGradient = (detailA.xy * 2.0 - 1.0) * 0.65
      + (detailB.xy * 2.0 - 1.0) * 0.35;
    gradient += textureGradient * detail * 0.65;
    gradient *= mix(0.35, 1.0, shoreAttenuation);
    vec3 normal = normalize(vec3(-gradient.x * 3.0, 1.0, -gradient.y * 3.0));
    if (dot(normal, viewDirection) < 0.0) normal = -normal;

    // Add medium waves to the interpolated vertex height for readable crests
    // and troughs without requiring a dense mesh across the whole ocean.
    float mediumAttenuation = mix(0.20, 1.0, smoothstep(0.0, 4.0, depth));
    float waveHeight = vWave
      + sin(dot(vWorldPosition.xz, uWindDir * 0.22) + uTime * (1.55 + uWindSpeed * 0.6)) * 0.045 * mediumAttenuation * (0.55 + 0.45 * uWaveAmp)
      + sin(dot(vWorldPosition.xz, vec2(-uWindDir.y, uWindDir.x) * 0.29) + uTime * 1.85) * 0.025 * mediumAttenuation * (0.55 + 0.45 * uWaveAmp);
    float crest = smoothstep(0.12, 0.58, waveHeight);
    float trough = smoothstep(0.12, 0.58, -waveHeight);
    float fresnel = pow(1.0 - max(dot(normal, viewDirection), 0.0), 3.0);
    float current = 0.5 + 0.5 * sin(
      vWorldPosition.x * 0.075 + sin(vWorldPosition.z * 0.041 + uTime * 0.25)
    ) * sin(vWorldPosition.z * 0.063 - uTime * 0.18);

    vec3 sunDirection = normalize(uSunDir);
    vec3 color = mix(
      uDeepColor,
      uShallowColor,
      clamp(0.20 + crest * 0.38 - trough * 0.16 + fresnel * 0.24 + (current - 0.5) * 0.04, 0.0, 1.0)
    );
    color = mix(color, uShoreColor, shallow * 0.32);
    color = mix(color, uSkyColor, fresnel * 0.18);
    float sunFacing = clamp(dot(normal, sunDirection), 0.0, 1.0);
    color *= 0.65 + sunFacing * 0.55;

    vec3 halfDirection = normalize(sunDirection + viewDirection);
    float specular = pow(max(dot(normal, halfDirection), 0.0), 24.0);
    color += uSunColor * specular * (0.25 + detail * 0.75) * 0.55;

    // Foam follows moving depth contours, so it gathers along the actual
    // shoreline instead of forming a regular pattern across open water.
    float foamNoise = detailA.a * 0.65 + detailB.a * 0.35;
    float foamDepth = 0.85 + 0.35 * sin(
      uTime * 1.30 + dot(vWorldPosition.xz, uWindDir * 0.08 + vec2(-uWindDir.y, uWindDir.x) * 0.05)
    );
    float foamBand = 1.0 - smoothstep(0.0, 0.48, abs(depth - foamDepth));
    float foamEdge = 1.0 - smoothstep(0.0, 2.2, depth);
    float foamBreak = smoothstep(
      0.25,
      0.70,
      foamNoise + 0.10 * sin(uTime * 1.70 + dot(vWorldPosition.xz, vec2(0.31, 0.27)))
    );
    float foamWash = (1.0 - smoothstep(0.0, 2.0, depth)) * smoothstep(0.62, 0.84, foamNoise);
    float foam = clamp(
      (foamBand * 0.75 + foamEdge * 0.25) * foamBreak + foamWash * 0.25,
      0.0,
      1.0
    ) * detail;
    color = mix(color, vec3(0.78, 0.91, 0.90), foam * 0.72);
    float whitecap = smoothstep(0.58, 0.95, waveHeight / max(0.05, uWaveAmp))
      * clamp(uWaveAmp - 0.75, 0.0, 1.4)
      * (0.4 + 0.6 * foamNoise)
      * shoreAttenuation;
    color = mix(color, vec3(0.93, 0.97, 0.99), clamp(whitecap, 0.0, 1.0) * 0.5);

    float alpha = uUnderwater > 0.5 ? 0.42 : mix(0.72, 0.94, smoothstep(0.0, 3.0, depth));
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** A camera-following ocean surface with world-anchored, animated waves. */
export class Ocean {
  constructor(scene, worldSeed = 'SEA-2026') {
    this.normalTexture = createOceanNormalTexture();
    this.depth = new OceanDepth(worldSeed);
    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uShallowColor: { value: new THREE.Color(0x167f96) },
        uDeepColor: { value: new THREE.Color(0x073b59) },
        uShoreColor: { value: new THREE.Color(0x65c7c2) },
        uSkyColor: { value: new THREE.Color(0x8fc5d2) },
        uSunColor: { value: new THREE.Color(0xffe0a3) },
        uSunDir: { value: new THREE.Vector3(-0.45, 0.78, 0.35) },
        uWindDir: { value: new THREE.Vector2(0.865, -0.501) },
        uWindSpeed: { value: 0.5 },
        uWaveAmp: { value: 1 },
        uNormalMap: { value: null },
        uTerrainHeightMap: { value: null },
        uDepthCenter: { value: new THREE.Vector2() },
        uDepthRange: { value: this.depth.range },
        uDepthEnabled: { value: 0 },
        uCameraPosition: { value: new THREE.Vector3() },
        uUnderwater: { value: 0 },
        uWorldBounds: { value: new THREE.Vector4(
          WORLD_BOUNDS.minX,
          WORLD_BOUNDS.maxX,
          WORLD_BOUNDS.minZ,
          WORLD_BOUNDS.maxZ,
        ) },
      },
    ]);
    this.uniforms.uNormalMap.value = this.normalTexture;
    this.uniforms.uTerrainHeightMap.value = this.depth.texture;
    this.uniforms.uDepthCenter.value = this.depth.center;
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    // The long swells need enough vertices to bend the surface itself; the
    // fragment ripples supply detail without another high-resolution mesh.
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(3200, 3200, 192, 192), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = 0;
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'bounded-ocean';
    scene.add(this.mesh);
  }

  /** Scale swell amplitude from wind speed (sea state simulation). */
  setSeaState(windSpeed) {
    const hs = significantWaveHeight(windSpeed);
    this.uniforms.uWaveAmp.value = THREE.MathUtils.clamp(hs / 1.8, 0.35, 2.8);
    return this.uniforms.uWaveAmp.value;
  }

  /**
   * JS mirror of the vertex swell (open-water approximation, without
   * shore attenuation) for gameplay bobbing: returns wave height (m)
   * at a world point and time under the current wind/sea uniforms.
   */
  sampleWaveHeight(x, z, time) {
    const dir = this.uniforms.uWindDir.value;
    const spd = this.uniforms.uWindSpeed.value;
    const amp = this.uniforms.uWaveAmp.value;
    const px = -dir.y;
    const pz = dir.x;
    const dot = (ax, az) => x * ax + z * az;
    const a = Math.sin(dot(dir.x * 0.053, dir.y * 0.053) + time * (0.72 + spd * 0.45)) * 0.42;
    const b = Math.sin(dot(px * 0.062, pz * 0.062) + time * 0.61) * 0.28;
    const c = Math.sin(dot((dir.x * 0.8 + px * 0.6) * 0.088, (dir.y * 0.8 + pz * 0.6) * 0.088)
      + time * 1.03) * 0.14;
    const d = Math.sin(dot((dir.x * 0.6 - px * 0.8) * 0.144, (dir.y * 0.6 - pz * 0.8) * 0.144)
      + time * 1.35) * 0.06;
    return (a + b + c + d) * amp;
  }

  update(time, position, camera) {
    this.uniforms.uTime.value = Number.isFinite(time) ? time : 0;
    this.uniforms.uCameraPosition.value.copy(camera.position);
    this.uniforms.uUnderwater.value = camera.position.y < 0 ? 1 : 0;
    this.depth.update(position);
    this.uniforms.uDepthEnabled.value = this.depth.enabled ? 1 : 0;
    // Keep the high-resolution patch centered on the player. At extreme
    // altitudes enlarge the patch without scaling its vertical wave displacement.
    const oceanScale = Math.max(1, Math.abs(position.y) / 1000);
    this.mesh.scale.set(oceanScale, oceanScale, 1);
    this.mesh.position.x = position.x;
    this.mesh.position.z = position.z;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.normalTexture.dispose();
    this.depth.dispose();
    this.mesh.removeFromParent();
  }
}
