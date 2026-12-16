namespace Orbit.Core;

public static class OrderValidator
{
    public static bool IsValid(decimal amount)
        => amount > 0 && amount <= 10_000m;
}
