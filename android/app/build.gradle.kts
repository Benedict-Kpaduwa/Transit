import com.android.build.api.variant.ResValue
import java.net.URI
import java.util.Properties

plugins {
    id("com.android.application")
}

val site = URI(providers.gradleProperty("siteUrl").get().trimEnd('/'))
// Made by setup-signing.sh. Without it, release builds come out unsigned.
val signing = rootProject.file("signing.properties").takeIf { it.exists() }?.let { file ->
    Properties().apply { file.inputStream().use(::load) }
}

android {
    namespace = "com.benedictkpaduwa.transit"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.benedictkpaduwa.transit"
        minSdk = 26
        targetSdk = 36
        // Google Play wants a higher number each time.
        versionCode = 1
        versionName = "1.0"

        manifestPlaceholders["siteScheme"] = site.scheme
        manifestPlaceholders["siteHost"] = site.host
        resValue("string", "site_url", "$site")
        resValue(
            "string", "asset_statements",
            """[{ \"relation\": [\"delegate_permission/common.handle_all_urls\"], """ +
                """\"target\": { \"namespace\": \"web\", \"site\": \"$site\" } }]""",
        )
        resValue("string", "to_work_url", "$site/#commute=work")
        resValue("string", "to_home_url", "$site/#commute=home")
    }

    buildFeatures {
        resValues = true
    }

    signingConfigs {
        if (signing != null) {
            create("release") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        debug {
            // Beside the real one on the same phone.
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }
}

androidComponents {
    onVariants { variant ->
        // Shortcuts have to name the app they belong to, and debug's name differs.
        variant.resValues.put(
            variant.makeResValueKey("string", "package_name"),
            variant.applicationId.map { ResValue(it) },
        )
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
