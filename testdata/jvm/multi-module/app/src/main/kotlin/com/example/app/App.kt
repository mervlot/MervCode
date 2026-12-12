package com.example.app

import com.example.lib.Library

fun main() {
    // Mixed Java/Kotlin: Kotlin calls a Java class from the sibling project,
    // and a Java class from the same module.
    println("${Messages().prefix()} from ${Library().describe()}")
}
