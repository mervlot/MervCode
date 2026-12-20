#include <stdio.h>

int main(void) {
    int number;
    int sum = 0;

    // 1. Get user input
    printf("Enter a positive integer: ");
    scanf("%d", &number);

    // 2. Conditional check (if-else)
    if (number % 2 == 0) {
        printf("%d is an even number.\n", number);
    } else {
        printf("%d is an odd number.\n", number);
    }

    // 3. Loop to calculate sum from 1 to number
    for (int i = 1; i <= number; i++) {
        sum += i;
    }

    // 4. Print final output
    printf("The sum of numbers from 1 to %d is: %d\n", number, sum);
              
    return 0;
}
