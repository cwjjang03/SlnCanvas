using Orbit.Shared;

namespace Orbit.Messaging;

public sealed class EventBus
{
    public event Action<Order>? OrderPlaced;

    public Task PublishAsync(Order order)
    {
        OrderPlaced?.Invoke(order);
        return Task.CompletedTask;
    }
}
