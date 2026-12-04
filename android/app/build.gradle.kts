plugins {
    id("com.android.application")
}

// Numéro de version : fourni par GitHub Actions (numéro de build), sinon 1
val buildNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "fr.mediamanagerr.tv"
    compileSdk = 34

    defaultConfig {
        applicationId = "fr.mediamanagerr.tv"
        minSdk = 21
        targetSdk = 34
        versionCode = buildNumber
        versionName = "1.$buildNumber"
    }

    // Clé de signature propre à l'appli (fichier du dépôt) : chaque nouvel APK s'installe
    // par-dessus le précédent sans perdre l'adresse du serveur ni la connexion.
    signingConfigs {
        create("release") {
            storeFile = file("mediamanagerr-tv.keystore")
            storePassword = "mediamanagerr"
            keyAlias = "mediamanagerr"
            keyPassword = "mediamanagerr"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
