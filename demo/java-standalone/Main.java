public class Main {
    public static void main(String[] args) {
        var message = "hello";
        System.out.println(message);
        greet("merv");
    }

    static void greet(String name) {
        var upper = name.toUpperCase();
        System.out.println("hi " + upper);
    }
}
