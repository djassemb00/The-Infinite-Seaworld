shader_type spatial;
render_mode blend_mix, cull_disabled;

// Endless stylized ocean. The mesh follows the player (snapped to a
// grid in world.gd); all wave motion is computed from world position
// so the surface never visibly swims while the plane re-centres.

uniform vec4 shallow_color : source_color = vec4(0.16, 0.48, 0.55, 0.78);
uniform vec4 deep_color : source_color = vec4(0.03, 0.20, 0.38, 0.88);
uniform float wave_speed = 1.1;

varying vec3 world_position;

void vertex() {
	vec4 wp = MODEL_MATRIX * vec4(VERTEX, 1.0);
	world_position = wp.xyz;
	float w = sin(wp.x * 0.045 + TIME * wave_speed) * 0.22
		+ cos(wp.z * 0.038 + TIME * wave_speed * 0.8) * 0.20
		+ sin((wp.x + wp.z) * 0.012 + TIME * 0.5) * 0.30;
	VERTEX.y += w;
}

void fragment() {
	float fresnel = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 2.0);
	vec3 col = mix(deep_color.rgb, shallow_color.rgb, fresnel * 0.85 + 0.10);
	float sparkle = sin(world_position.x * 1.7 + TIME * 2.0)
		* sin(world_position.z * 1.9 - TIME * 1.7);
	col += vec3(0.05) * smoothstep(0.75, 1.0, sparkle);
	ALBEDO = col;
	ALPHA = mix(deep_color.a, shallow_color.a, fresnel);
	ROUGHNESS = 0.35;
	SPECULAR = 0.65;
}
