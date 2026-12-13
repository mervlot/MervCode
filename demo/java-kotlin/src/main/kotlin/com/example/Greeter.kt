package com.example

import org.apache.commons.lang3.StringUtils

object Greeter {
    @JvmStatic
    fun message(name: String): String = "Hello, " + StringUtils.capitalize(name) + "!"
}
