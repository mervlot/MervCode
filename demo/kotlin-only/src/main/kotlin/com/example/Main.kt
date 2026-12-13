package com.example

import org.apache.commons.lang3.StringUtils

fun main() {
    val name = StringUtils.capitalize("kotlin-only")
    println("$name ok=${name.isNotEmpty()}")
}
