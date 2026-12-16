using System.Collections.Concurrent;
using Orbit.Shared;

namespace Orbit.Data;

public sealed class OrderStore
{
    private readonly ConcurrentDictionary<Guid, Order> _orders = new();

    public Task SaveAsync(Order order)
    {
        _orders[order.Id] = order;
        return Task.CompletedTask;
    }

    public Order? Get(Guid id)
        => _orders.GetValueOrDefault(id);
}
