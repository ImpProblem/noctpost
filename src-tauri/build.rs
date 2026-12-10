fn main() {
    // The Google OAuth client secret is not committed. Provide it through
    // `src-tauri/google.secret` (gitignored) or the GOOGLE_CLIENT_SECRET env.
    let secret = std::fs::read_to_string("google.secret")
        .ok()
        .map(|value| value.trim().to_string())
        .or_else(|| std::env::var("GOOGLE_CLIENT_SECRET").ok())
        .unwrap_or_default();
    println!("cargo:rustc-env=GOOGLE_CLIENT_SECRET={secret}");
    println!("cargo:rerun-if-changed=google.secret");
    println!("cargo:rerun-if-env-changed=GOOGLE_CLIENT_SECRET");

    tauri_build::build()
}
