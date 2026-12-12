package com.example

import kotlin.test.Test
import kotlin.test.assertEquals

class GreeterTest {
    @Test
    fun greetsByName() {
        assertEquals("Hello, Kotlin!", Greeter("Kotlin").greeting())
    }
}
