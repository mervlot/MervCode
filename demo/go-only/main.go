package main

import "fmt"

// Greet returns a greeting for name.
func Greet(name string) string {
	return "Hello, " + name + "!"
}

func main() {
	fmt.Println(Greet("MervCode"))
}
