shader_type spatial;
render_mode unshaded, cull_back, fog_disabled;

// Real moon surface map (equirectangular, baked linear into
// assets/textures/moon.dat) with correct phase shading: the lit
// fraction comes from the angle between the surface normal and
// the direction TO the sun, so crescent/gibbous terminators fall
// where they belong. A faint earthshine floor keeps the dark
// side barely visible, as in reality.

uniform sampler2D albedo : filter_linear_mipmap, repeat_enable;
uniform vec3 sun_dir = vec3(0.0, 1.0, 0.0);

void fragment() {
	vec3 tex = texture(albedo, UV).rgb;
	vec3 wn = normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz);
	float ndl = dot(wn, normalize(sun_dir));
	float lit = smoothstep(-0.10, 0.30, ndl);
	ALBEDO = tex * (0.05 + lit * 1.25);
}
