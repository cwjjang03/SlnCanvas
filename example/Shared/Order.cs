namespace Orbit.Shared;

public sealed record Order(
    Guid Id,
    string CustomerId,
    decimal Amount);
