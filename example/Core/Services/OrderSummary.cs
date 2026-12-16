using Orbit.Shared;

namespace Orbit.Core.Services;

public sealed class OrderSummary
{
    public decimal Total(IEnumerable<Order> orders)
        => orders.Sum(order => order.Amount);
}
