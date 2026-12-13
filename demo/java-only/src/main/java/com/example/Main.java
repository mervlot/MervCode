package com.example;

import com.google.gson.Gson;
import java.util.Map;

public class Main {
    public static void main(String[] args) {
        Gson gson = new Gson();
        String json = gson.toJson(Map.of("app", "java-only", "ok", true));
        System.out.println(json);
    }
}
