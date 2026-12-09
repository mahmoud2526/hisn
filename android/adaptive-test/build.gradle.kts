// JVM unit tests for the pure-Kotlin parts of Screen Guard (no Android SDK needed):
//   cd android/adaptive-test && gradle test
plugins { kotlin("jvm") version "2.0.21" }
repositories { mavenCentral() }
dependencies { testImplementation(kotlin("test")) }
sourceSets {
    main {
        kotlin.srcDir("../app/src/main/kotlin")
        kotlin.include("com/hisn/app/screenguard/AdaptiveScan.kt", "com/hisn/app/filter/FilterRules.kt", "com/hisn/app/filter/DnsPacket.kt")
    }
}
kotlin { jvmToolchain(21) }
tasks.test { useJUnitPlatform() }
