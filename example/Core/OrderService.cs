using Orbit.Data;
using Orbit.Messaging;
using Orbit.Shared;

namespace Orbit.Core;

public sealed class OrderService
{
    private readonly OrderStore _store;
    private readonly EventBus _events;

    public OrderService(OrderStore store, EventBus events)
    {
        _store = store;
        _events = events;
    }

    public async Task<Order> PlaceAsync(
        string customerId,
        decimal amount)
    {
        ArgumentException.ThrowIfNullOrEmpty(customerId);

        if (amount <= 0)
            throw new ArgumentOutOfRangeException(nameof(amount));

        var order = new Order(Guid.NewGuid(), customerId, amount);

        await _store.SaveAsync(order);
        await _events.PublishAsync(order);
        return order;
    }
}
