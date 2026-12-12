plugins {
    kotlin("jvm") version "2.5.0"
    application
}

repositories {
    mavenCentral()
}

dependencies {
    implementation(project(":lib"))
}

application {
    mainClass = "com.example.app.AppKt"
}

kotlin {
    jvmToolchain(21)
}
