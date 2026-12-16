using Orbit.Core;
using Orbit.Shared;

namespace Orbit.Api;

public sealed class OrdersEndpoint(OrderService orders)
{
    public Task<Order> PostAsync(string customer, decimal total)
        => orders.PlaceAsync(customer, total);
}
